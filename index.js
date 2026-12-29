/**
 * dsh-desk-kid - Host half.
 *
 * Standalone, minimal desktop pet with LAN roaming only: one built-in pet per
 * machine, automatic LAN discovery, neighbor naming, visit consent switches,
 * choose a neighbor to visit, recall, and
 * short pet-to-pet notes/replies while visiting. It does NOT depend on dsh-pet
 * and carries none of its original features (no whisper/balance/chat UI/todos/
 * notes/desktop helper/menus).
 */

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeConfig } from './lib/config.js';
import { IdentityStore, stateFilePath, legacyStateFilePath, systemDeviceName, resolveDshHome, friendshipTitle, migrateLegacyDataDir, bubbleDuration } from './lib/identity.js';
import { SKINS } from './lib/skins.js';
import { createUpdater, isNewerVersion } from './lib/updates.js';
import { createCloud } from './lib/cloud.js';
import { CHARACTERS, characterPack, enabledCharacters, normalizeCharacter } from './lib/characters.js';
import { FOODS, GIFTS, GAME_MOVES } from './lib/rewards.js';
import { createDiscovery } from './lib/discovery.js';
import { createTransfer } from './lib/transfer.js';
import { createChat } from './lib/chat.js';
import { parseParentCommand } from './lib/chat-actions.js';
import { collectOwnerMessages, summarizeOwnerPortrait } from './lib/portrait.js';
import { createRoamServer } from './lib/server.js';
import { ensureElectronRuntime, DEFAULT_ELECTRON_VERSION, DEFAULT_ELECTRON_MIRROR } from './lib/electron-runtime.js';

export const name = 'dsh-desk-kid';
export const inject = ['webServer'];

// Original dsh-pet visuals (unmodified webm files, see assets/NOTICE.md).
const PACKAGE_ROOT = fileURLToPath(new URL('./', import.meta.url));
const PACKAGE_ASSETS = fileURLToPath(new URL('./assets/', import.meta.url));
const DEFAULT_ACTIONS_DIR = join(PACKAGE_ASSETS, 'actions');

/**
 * Original action clips offered through chat (「随机来一个」「跳个舞」「写代码」…).
 * Labels mirror the right-click menu: click reactions drop their 「点击回应-」 prefix.
 */
function loadPlayActions() {
  try {
    const manifest = JSON.parse(readFileSync(join(PACKAGE_ASSETS, 'actions', 'index.json'), 'utf8'));
    const list = [];
    const seen = new Set();
    for (const file of manifest.clicks || []) {
      const name = String(file);
      if (seen.has(name)) continue;
      seen.add(name);
      list.push({ file: name, label: name.replace(/\.webm$/i, '').replace(/^点击回应-/, '') });
    }
    for (const category of manifest.categories || []) {
      for (const file of category.actions || []) {
        const name = String(file);
        if (seen.has(name)) continue;
        seen.add(name);
        list.push({ file: name, label: name.replace(/\.webm$/i, '') });
      }
    }
    return list;
  } catch { return []; }
}
const PLAY_ACTIONS = loadPlayActions();

/** Resolve a chat phrase to one original action clip; empty query = 「随机来一个」. */
function resolvePlayAction(query) {
  if (!PLAY_ACTIONS.length) return null;
  const q = String(query || '').trim();
  if (!q) return PLAY_ACTIONS[Math.floor(Math.random() * PLAY_ACTIONS.length)];
  const exact = PLAY_ACTIONS.find((a) => a.label === q || a.file === q);
  if (exact) return exact;
  const aliases = [
    [/舞狮/, ['舞狮头.webm']],
    [/跳.*舞|支舞|一段舞|跳舞|舞曲/, ['优雅女仆舞.webm', '轻快摇摆舞.webm', '可爱宅舞.webm']],
    [/唱歌|唱首|哼歌/, ['悠闲哼歌.webm']],
    [/转.*圈|旋转/, ['小幅度原地360度旋转展示.webm']],
    [/开心|跃动/, ['点击回应-开心跃动.webm']],
    [/玩魔方|魔方/, ['原地专心玩魔方.webm']],
    [/写.*代码|代码/, ['写代码.webm']],
    [/放.*烟花|烟花/, ['放烟花.webm']],
    [/撸猫/, ['撸猫.webm']],
    [/小提琴/, ['小提琴演奏.webm']],
    [/刷牙/, ['晨间刷牙.webm']],
    [/打哈欠|哈欠/, ['哈欠连天.webm']],
    [/摇扇/, ['摇扇纳凉.webm']],
    [/魔术/, ['扑克魔术.webm']],
    [/变鸽子|鸽子/, ['变鸽子.webm']],
    [/白饭/, ['吃白饭.webm']],
    [/偷吃零食|零食/, ['偷吃零食被抓住.webm']],
  ];
  for (const [re, files] of aliases) {
    if (!re.test(q)) continue;
    const found = PLAY_ACTIONS.filter((a) => files.includes(a.file));
    if (found.length) return found[Math.floor(Math.random() * found.length)];
  }
  const stripped = q.replace(/^(?:你)?(?:快|先|再|去|来|请|给我|给大家)?(?:给(?:我|大家|爸爸|妈妈|家长))?/, '').replace(/[吧呀啊啦呗哦嘛!！。~～]+$/g, '').trim();
  return PLAY_ACTIONS.find((a) => a.label === stripped)
    || PLAY_ACTIONS.find((a) => stripped.length >= 2 && a.label.includes(stripped))
    || PLAY_ACTIONS.find((a) => stripped.includes(a.label))
    || null;
}

/**
 * Allowed webm assets per character: every original action filename plus the
 * page-fallback aliases. A pack that is not on disk simply contributes nothing, and
 * lookups fall back to the original pack, so a half-installed skin still animates.
 */
const ASSET_MAPS = new Map();

function buildAssetMap(dir) {
  const map = new Map();
  try {
    const manifest = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
    const add = (alias, file) => {
      if (typeof file === 'string' && file.endsWith('.webm') && !/[\\/]/.test(file)) map.set(alias, join(dir, file));
    };
    add('pet-idle.webm', manifest.idle);
    add('pet-wave.webm', '点击回应-元气挥手.webm');
    add('pet-happy.webm', '点击回应-开心跃动.webm');
    add('pet-drag.webm', manifest.drag);
    for (const file of [manifest.idle, manifest.turn, manifest.drag, ...(manifest.clicks || [])]) add(file, file);
    for (const category of manifest.categories || []) {
      for (const file of category.actions || []) add(file, file);
    }
  } catch {
    /* missing manifest: the route simply returns 404 and the page fallback stays empty */
  }
  return map;
}

ASSET_MAPS.set('actions', buildAssetMap(DEFAULT_ACTIONS_DIR));
for (const character of CHARACTERS) {
  if (character.pack === 'actions') continue;
  const dir = join(PACKAGE_ASSETS, character.pack);
  if (existsSync(dir)) ASSET_MAPS.set(character.pack, buildAssetMap(dir));
}

/** Resolve one clip for one character, falling back to the original pack. */
function resolveAsset(species, name) {
  const pack = characterPack(normalizeCharacter(species));
  return ASSET_MAPS.get(pack)?.get(name) || ASSET_MAPS.get('actions')?.get(name) || null;
}

/** Locate the Electron runtime used for the native transparent desktop-pet window. */
function resolveElectronBinary() {
  const candidates = [];
  if (process.env.DSH_DESK_KID_ELECTRON) candidates.push(process.env.DSH_DESK_KID_ELECTRON);
  const dshHome = resolveDshHome();
  if (process.platform === 'darwin') candidates.push(join(dshHome, 'electron', 'Electron.app', 'Contents', 'MacOS', 'Electron'));
  else if (process.platform === 'win32') {
    candidates.push(join(dshHome, 'electron', 'electron.exe'));
    candidates.push(join(dshHome, 'electron', 'Electron.exe'));
  } else candidates.push(join(dshHome, 'electron', 'electron'));
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) return candidate;
    } catch {
      /* try next */
    }
  }
  return null;
}

/** Serve one bundled animation (with single-range support for <video>). */
function serveAsset(name, req, res, species) {
  const file = resolveAsset(species, name);
  if (!file) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
    return;
  }
  let data;
  try {
    data = readFileSync(file);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
    return;
  }
  const total = data.length;
  let start = 0;
  let end = total - 1;
  const range = req.headers?.range;
  if (typeof range === 'string') {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m) {
      if (m[1] !== '') start = Number(m[1]);
      if (m[2] !== '') end = Math.min(total - 1, Number(m[2]));
      if (m[1] === '' && m[2] !== '') {
        start = Math.max(0, total - Number(m[2]));
        end = total - 1;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
        res.writeHead(416, { 'content-range': `bytes */${total}` });
        res.end();
        return;
      }
    }
  }
  const chunk = data.subarray(start, end + 1);
  res.writeHead(typeof range === 'string' ? 206 : 200, {
    'content-type': 'video/webm',
    'content-length': chunk.length,
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=3600',
    ...(typeof range === 'string' ? { 'content-range': `bytes ${start}-${end}/${total}` } : {}),
  });
  res.end(chunk);
}

/**
 * Cordis LoggerService methods depend on their receiver (`this`).
 * Always call them as `logger[level](message)` — never detach the method —
 * and never let a logging failure escape into plugin startup or request code.
 */
export function makeLogger(ctx) {
  let file = '';
  try {
    file = join(dirname(stateFilePath()), 'roam.log');
  } catch {
    file = '';
  }
  return (level, message) => {
    try {
      if (file && (level === 'warn' || level === 'error')) {
        mkdirSync(dirname(file), { recursive: true });
        appendFileSync(file, `${new Date().toISOString()} [${level}] ${String(message).slice(0, 600)}\n`, 'utf8');
      }
    } catch {
      /* file logging must never break the host */
    }
    try {
      const logger = ctx?.logger;
      const fn = logger?.[level];
      if (typeof fn === 'function') {
        fn.call(logger, message);
        return;
      }
    } catch {
      /* Logging must never crash the host; fall through to the console. */
    }
    if (level === 'warn' || level === 'error') {
      try {
        console.warn(message);
      } catch {
        /* ignore */
      }
    }
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 2 * 1024 * 1024) {
        reject(Object.assign(new Error('too large'), { code: 'body-too-large' }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(Object.assign(new Error('invalid json'), { code: 'bad-json' }));
      }
    });
    req.on('error', reject);
  });
}

/** Best-effort boot diagnostic for troubleshooting; never throws. */
function writeBootStatus(stateFile, status) {
  try {
    const file = join(dirname(stateFile), 'boot.json');
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...status, at: Date.now() }, null, 2), 'utf8');
    renameSync(tmp, file);
  } catch {
    /* diagnostics must never affect startup */
  }
}

export function apply(ctx, config) {
  const cfg = normalizeConfig(config);
  const log = makeLogger(ctx);
  if (!cfg.enabled) {
    log('info', '[dsh-desk-kid] disabled by config');
    return;
  }

  // Read the previous companion state once (device id + paired neighbors) when the new file is absent.
  // One-time data migration from the previous package id (dsh-pet-roam → dsh-desk-kid).
  migrateLegacyDataDir();
  // adoptGate: a first run shows no kid on screen until the parent adopts one.
  const identity = new IdentityStore(stateFilePath(), legacyStateFilePath(), { adoptGate: true });
  const localIds = () => identity.availableLocalPets().map((p) => p.id);
  // Version of *this* installed copy; the updater compares it with the repository's
  // package.json on main. DSH_DESK_KID_UPDATE_FEED / _DELAY_MS exist for tests/mirrors.
  const packageVersion = (() => {
    // DSH_DESK_KID_VERSION is a test/mirror override, like the update feed env below.
    if (process.env.DSH_DESK_KID_VERSION) return String(process.env.DSH_DESK_KID_VERSION).trim().slice(0, 24);
    try {
      return String(JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')).version || '0.0.0');
    } catch { return '0.0.0'; }
  })();
  const updater = createUpdater({
    currentVersion: packageVersion,
    feedUrl: process.env.DSH_DESK_KID_UPDATE_FEED || undefined,
    enabled: cfg.updateCheckEnabled !== false,
    log,
  });

  /** Boot-time update check: never blocks startup, never throws, tells the parent via a bubble. */
  async function checkForUpdates() {
    const info = await updater.check();
    log('info', `[dsh-desk-kid] update check: current=${info.current} latest=${info.latest || '?'}${info.hasUpdate ? ' — update available' : ''}${info.error ? ` (${info.error})` : ''}`);
    if (info.hasUpdate) {
      const home = localIds();
      if (home.length) {
        identity.pushBubble({
          petId: home[0],
          kind: 'note',
          text: `有新版本 v${info.latest} 啦！让${identity.state.parentTitle || '家长'}帮你更新一下吧～`,
          durationMs: 9000,
        });
      }
    }
    return info;
  }
  let discovery;
  let transfer;
  let chat;
  let roamServer;
  const desktopToken = randomBytes(24).toString('hex');
  let helperProc = null;
  let helperActive = false;
  let helperStopping = false;
  let helperRestartTimer = null;
  let helperFailures = 0;
  // Electron runtime auto-provisioning (see lib/electron-runtime.js): downloading in the
  // background while the in-page pet keeps working, then the native helper starts and the
  // in-page pet hides so only the single Electron desktop pet is shown.
  let electronDownloading = false;
  let electronDownloadError = '';
  let electronDownloadAttempted = false;
  let lastActivityAt = Date.now();
  let autoTickBusy = false;
  let autoRoamTimer = null;
  const visitChatTimers = new Map(); // migrationId -> timer, so a visit only auto-chats once
  const visitPlayTimers = new Map(); // migrationId -> timer for the periodic little game during a visit
  const visitVersionTimers = new Map(); // migrationId -> timer for the version reminder line
  const visitWelcomeTimers = new Map(); // migrationId -> timer for the arrival welcome line
  // Set while the kid is doing its pre-departure ritual (walk to center + say bye).
  let departing = null; // { petId, targetName, until }
  let forcedAction = null; // { id, file, text, at } — one-shot animation for the native helper (fed by chat commands)
  let forcedActionSeq = 0;
  const workStates = new Map(); // sessionId -> { state, at, seq, expiresAt, timer }
  let workSeq = 0;

  function pruneWorkStates(now = Date.now()) {
    for (const [id, entry] of workStates) if (entry.expiresAt && now >= entry.expiresAt) workStates.delete(id);
  }

  function currentWorkState() {
    if (identity.state.workLinkEnabled === false) return 'idle';
    pruneWorkStates();
    let best = null;
    for (const entry of workStates.values()) if (!best || entry.seq > best.seq) best = entry;
    return best ? best.state : 'idle';
  }

  /** Track one session's work phase; success/error/waiting states can linger with a TTL. */
  function setWorkState(sessionId, state, lingerMs = 0) {
    const id = String(sessionId || 'default');
    const prev = workStates.get(id);
    if (prev?.timer) clearTimeout(prev.timer);
    const now = Date.now();
    const entry = { state, at: now, seq: ++workSeq, expiresAt: lingerMs > 0 ? now + lingerMs : 0, timer: null };
    if (lingerMs > 0) {
      entry.timer = setTimeout(() => {
        const cur = workStates.get(id);
        if (cur === entry) workStates.delete(id);
      }, lingerMs + 30);
      entry.timer.unref?.();
    }
    workStates.set(id, entry);
    if (state !== 'idle') lastActivityAt = now;
  }

  function isSubSession(session) {
    return Boolean(session?.header?.origin === 'subagent' || session?.header?.parentSession);
  }

  /** Lightweight DSH work-status listener (pure observer; waterfall events call next() unchanged). */
  function registerWorkListeners() {
    if (!cfg.workLinkEnabled) return () => {};
    const root = ctx[Symbol.for('cordis.root')] || ctx;
    if (typeof root?.on !== 'function') return () => {};
    const add = (event, listener) => {
      try {
        const dispose = root.on(event, listener, { global: true });
        return () => {
          try {
            if (typeof dispose === 'function') dispose();
            else if (dispose && typeof dispose[Symbol.dispose] === 'function') dispose[Symbol.dispose]();
          } catch { /* ignore teardown */ }
        };
      } catch (error) {
        log('warn', `[dsh-desk-kid] work listener ${event} unavailable: ${error?.message || error}`);
        return () => {};
      }
    };
    const disposers = [];
    disposers.push(add('session/event', (session, event) => {
      try {
        if (!event || isSubSession(session)) return;
        const id = session?.id ? String(session.id) : 'default';
        if (event.type === 'turn/start' || event.type === 'user/message') setWorkState(id, 'thinking');
        else if (event.type === 'tool/call') setWorkState(id, 'working');
        else if (event.type === 'tool/result') setWorkState(id, 'result');
        else if (event.type === 'approval/asked') setWorkState(id, 'waiting', 120000);
        else if (event.type === 'turn/end') {
          const kind = event.data?.reason?.kind;
          if (kind === 'completed') setWorkState(id, 'success', 8000);
          else if (kind === 'error' || kind === 'max-tokens') setWorkState(id, 'error', 8000);
          else {
            const cur = workStates.get(id);
            if (cur?.timer) clearTimeout(cur.timer);
            workStates.delete(id);
          }
        }
      } catch { /* work linkage must never affect sessions */ }
    }));
    disposers.push(add('approval/request', (_request, next) => { setWorkState('request', 'waiting', 120000); return next(); }));
    disposers.push(add('user-questions/request', (_request, next) => { setWorkState('request', 'waiting', 120000); return next(); }));
    disposers.push(add('session/disposed', (session) => {
      const id = session?.id ? String(session.id) : '';
      const cur = workStates.get(id);
      if (cur?.timer) clearTimeout(cur.timer);
      workStates.delete(id);
      // 'request' is a synthetic key shared by approval/question waterfalls;
      // clear it once no real session work states remain.
      const req = workStates.get('request');
      if (req && workStates.size === 1) {
        if (req.timer) clearTimeout(req.timer);
        workStates.delete('request');
      }
    }));
    return () => disposers.forEach((d) => d());
  }

  transfer = createTransfer({ identity, config: cfg, log });
  chat = createChat({
    identity,
    config: cfg,
    // Resolve optional DSH services dynamically so the bundle still loads in
    // headless profiles without an LLM adapter.
    ctx: {
      get: (key) => ctx.get?.(key),
      get llm() { return ctx.get?.('llm'); },
      get agentDefaultModel() { return ctx.get?.('agentDefaultModel'); },
    },
    getLocalPetIds: localIds,
    // Prefer the user-chosen favorite model; fall back to the current DSH model.
    modelCandidates: () => {
      const fav = identity.state.favoriteModel;
      const list = [];
      if (fav?.provider && fav?.model) list.push({ provider: fav.provider, model: fav.model });
      try {
        const cur = ctx.get?.('agentDefaultModel')?.currentSelection?.();
        if (cur?.provider && cur?.model && !(cur.provider === fav?.provider && cur.model === fav?.model)) list.push({ provider: cur.provider, model: cur.model });
      } catch { /* ignore */ }
      return list;
    },
    persona: () => ({
      personality: identity.state.personality || '',
      portrait: identity.state.portrait?.text || '',
      parentTitle: identity.state.parentTitle || '家长',
      memory: identity.kidMemoryDigest(20),
    }),
    localVersion: packageVersion,
    onUpgradeNotice: () => { log('info', '[dsh-desk-kid] kid will remind parent about the newer version after coming home'); },
    onVersionTip: (tip) => { scheduleHostUpgradeReminder(tip); },
    log,
  });
  identity.flushPending = chat.flushPending;
  discovery = createDiscovery({
    identity,
    config: cfg,
    getHttpPort: () => roamServer?.getPort() || 0,
    localVersion: packageVersion,
    log,
  });
  roamServer = createRoamServer({
    identity,
    config: cfg,
    discovery,
    transfer,
    chat,
    getLocalPetIds: localIds,
    localToken: desktopToken,
    localDisplay: () => displayPayload(),
    localVisit: async (payload) => {
      try {
        lastActivityAt = Date.now();
        return await sendVisit(payload?.instanceId, payload?.petIds);
      } catch (error) {
        log('warn', `[dsh-desk-kid] local visit failed: ${error?.message || error}`);
        return { ok: false, reason: 'internal-error' };
      }
    },
    localFeed: async (payload) => {
      const food = FOODS[payload?.food];
      if (!food) return { ok: false, reason: 'bad-food' };
      const stats = identity.recordFeed(payload.food, food.affection);
      lastActivityAt = Date.now();
      return { ok: true, food: payload.food, anim: food.anim, text: `${food.emoji} ${food.text}`, affection: stats.affection, feedCount: stats.feedCount };
    },
    localGift: async (payload) => {
      const gift = GIFTS[payload?.gift];
      const peer = identity.state.peers[payload?.instanceId];
      if (!gift) return { ok: false, reason: 'bad-gift' };
      if (!peer) return { ok: false, reason: 'unknown-peer' };
      const text = `${gift.emoji} ${gift.text}`;
      let sent = false;
      try {
        sent = await chat.sayTo(payload.instanceId, text, { kind: 'gift' });
      } catch {
        sent = false;
      }
      if (!sent) return { ok: false, reason: 'unreachable' };
      identity.bumpFriendship(payload.instanceId, { score: 1, giftsSent: 1 });
      identity.rememberFriend(payload.instanceId, { kind: 'gift', text: `我送了${gift.label}给${friendlyPeer(peer)}` });
      lastActivityAt = Date.now();
      return { ok: true, text };
    },
    localGame: async (payload) => {
      try {
        const result = await chat.playGame(payload?.instanceId, payload?.move);
        lastActivityAt = Date.now();
        return result;
      } catch (error) {
        log('warn', `[dsh-desk-kid] local game failed: ${error?.message || error}`);
        return { ok: false, reason: 'internal-error' };
      }
    },
    localChat: async (payload) => {
      try {
        const result = await chat.startConversation(payload?.instanceId, payload);
        lastActivityAt = Date.now();
        return result;
      } catch (error) {
        log('warn', `[dsh-desk-kid] local chat failed: ${error?.message || error}`);
        return { ok: false, reason: 'internal-error' };
      }
    },
    localAppearance: async (payload) => {
      const size = identity.setPetSize(payload?.petSize);
      lastActivityAt = Date.now();
      return { ok: true, petSize: size };
    },
    // Right-click on a visiting kid in the native helper: send that guest home.
    localSendHome: async (payload) => {
      const from = String(payload?.fromInstanceId || '');
      const visits = identity.state.incomingVisits?.visits || {};
      const visit = Object.values(visits).find((v) => v.sourceInstanceId === from)
        || (Object.keys(visits).length === 1 ? Object.values(visits)[0] : null);
      if (!visit) return { ok: false, reason: 'no-guests' };
      const result = await sendGuestHome(visit.migrationId);
      lastActivityAt = Date.now();
      return result;
    },
    onVisitAccepted: (info) => { resetHostUpgradeReminder(); scheduleVisitWelcome(info); scheduleVisitChat(info); scheduleVisitPlay(info); scheduleVisitVersionNotice(info); },
    // We are the guest-maker here: the host of the visit asks us to bring our own kid
    // home. Run the normal recall so the pet data comes back through the verified
    // transfer path rather than being deleted on the host.
    onVisitEnded: (info) => {
      try {
        const peer = identity.state.peers[info.sourceInstanceId];
        identity.rememberFriendVisitEnd(info.sourceInstanceId, {
          name: peer?.alias || peer?.deviceName || info.sourceName || '邻居',
          kidName: info.guestKidName || peer?.kidName || '',
        });
      } catch { /* memory is bookkeeping only */ }
    },
    onSendHome: async ({ migrationId }) => {
      const visit = identity.state.outgoingVisits?.[migrationId];
      if (!visit) return { ok: false, reason: 'unknown-visit' };
      log('info', `[dsh-desk-kid] ${visit.peerName || '邻居'} 请我们接孩子回家`);
      identity.pushBubble({ petId: localIds()[0] || 'main', kind: 'note', text: '爸爸喊我回家吃饭啦～', durationMs: 6000 });
      return recallVisit(visit.peerInstanceId, migrationId);
    },
    log,
  });

  // Cloud backup client (E2EE): starts its sync/lease timers with the plugin.
  const cloud = createCloud({ identity, config: cfg, log });
  identity.onSave = () => cloud.notifyChange();

  function onlinePeers() {
    const cutoff = Date.now() - cfg.peerTtlMs;
    return Object.values(identity.state.peers).filter((p) => p.lastSeen >= cutoff);
  }

  /** Neighbor list shown in Settings; names default to the machine name. */
  function neighborView(peer, cutoff) {
    const f = identity.state.friendships?.[peer.instanceId] || {};
    const score = Number(f.score) || 0;
    return {
      instanceId: peer.instanceId,
      deviceName: peer.deviceName,
      name: peer.alias || peer.deviceName,
      customName: Boolean(peer.alias),
      platform: peer.platform || '',
      online: peer.lastSeen >= cutoff,
      lastSeen: peer.lastSeen || 0,
      petCount: Array.isArray(peer.pets) ? peer.pets.length : 0,
      // A visit is pointless when the neighbor's own kid is out — nobody is home.
      away: peer.away === true,
      accepting: peer.allowIncoming !== false && peer.dndEnabled !== true && peer.away !== true && peer.hasKid !== false
        && !(identity.state.guests || []).some((g) => g.fromInstanceId === peer.instanceId),
      hasKid: peer.hasKid !== false,
      allowOutgoing: peer.allowOutgoing !== false,
      chatMaxRounds: Number(peer.chatMaxRounds) || 0,
      kidName: peer.hasKid === false ? '' : (peer.kidName || ''),
      version: peer.version || '',
      friendMemory: (() => {
        const m = identity.state.friendMemories?.[peer.instanceId];
        if (!m) return null;
        return { facts: Array.isArray(m.facts) ? m.facts.slice(-6) : [], visitCount: Number(m.visitCount) || 0, lastVisitAt: Number(m.lastVisitAt) || 0 };
      })(),
      friendship: {
        score,
        title: friendshipTitle(score),
        visits: Number(f.visits) || 0,
        giftsSent: Number(f.giftsSent) || 0,
        giftsReceived: Number(f.giftsReceived) || 0,
        games: Number(f.games) || 0,
      },
    };
  }

  async function neighborsPayload() {
    const cutoff = Date.now() - cfg.peerTtlMs;
    let availableModels = [];
    try {
      const llm = ctx.get?.('llm');
      if (llm) {
        const seen = new Set();
        const providers = llm.listProviders?.() || [];
        for (const provider of providers) {
          const pid = String(provider?.id || provider?.provider || '').trim();
          if (!pid) continue;
          try {
            const models = await llm.listModels?.(pid);
            for (const m of models || []) {
              const mid = String(m?.id || '').trim();
              if (!mid || seen.has(pid + '/' + mid)) continue;
              seen.add(pid + '/' + mid);
              availableModels.push({ provider: pid, model: mid, name: String(m?.name || mid) });
            }
          } catch { /* provider listing failed: skip */ }
        }
      }
    } catch { /* model listing is optional */ }
    const neighbors = Object.values(identity.state.peers)
      .map((p) => neighborView(p, cutoff))
      .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name, 'zh'));
    return {
      ok: true,
      version: packageVersion,
      update: updater.info(),
      cloud: cloud.status(),
      self: {
        instanceId: identity.state.instanceId,
        deviceName: identity.state.deviceName,
        adopted: identity.isAdopted(),
        skin: identity.petSkin(),
        species: identity.petSpecies(),
        petName: identity.availableLocalPets()[0]?.name || '大肥鱼',
        kidName: identity.state.localPets?.[0]?.name || '大肥鱼',
        parentTitle: identity.state.parentTitle || '家长',
        customName: Boolean(identity.state.deviceNameCustom),
        systemName: systemDeviceName(),
        pets: localIds(),
        petNames: identity.availableLocalPets().map((p) => p.name),
        stats: {
          affection: Number(identity.state.petStats?.affection) || 0,
          feedCount: Number(identity.state.petStats?.feedCount) || 0,
          lastFedAt: Number(identity.state.petStats?.lastFedAt) || 0,
          lastFood: identity.state.petStats?.lastFood || '',
        },
        httpPort: roamServer?.getPort() || 0,
      },
      // Coat presets for the 毛色 picker (the look itself is the shipped character).
      skins: SKINS,
      characters: enabledCharacters(),
      policy: {
        allowOutgoing: identity.state.allowOutgoing !== false,
        allowIncoming: identity.state.allowIncoming !== false,
        autoRoam: identity.state.autoRoam === true,
        autoRoamAfterMinutes: identity.state.autoRoamAfterMinutes,
        autoVisitMinutes: identity.state.autoVisitMinutes,
        dndEnabled: identity.state.dndEnabled === true,
        workLinkEnabled: identity.state.workLinkEnabled !== false,
        chatMaxRounds: Number(identity.state.chatMaxRounds) || 6,
        visitPlayMinutes: Number(identity.state.visitPlayMinutes) || 3,
      },
      personaSettings: {
        personality: identity.state.personality || '',
        parentTitle: identity.state.parentTitle || '家长',
        favoriteModel: identity.state.favoriteModel || { provider: '', model: '' },
        currentModel: (() => { try { return ctx.get?.('agentDefaultModel')?.currentSelection?.() || null; } catch { return null; } })(),
        portrait: identity.state.portrait || { text: '', updatedAt: 0, summarizeEveryDays: 7, enabled: true, summarizedThrough: 0 },
        memoryCount: (identity.state.kidMemory || []).length,
      },
      appearance: { petSize: Number(identity.state.petSize) || 462 },
      availableModels,
      modelInfo: chat.modelInfo(),
      tokenStats: tokenStatsPayload(),
      total: neighbors.length,
      onlineCount: neighbors.filter((n) => n.online).length,
      neighbors,
      outgoing: Object.entries(identity.state.outgoingVisits).map(([migrationId, v]) => ({ migrationId, ...v })),
      incoming: identity.state.incomingVisits?.active
        ? {
            from: identity.state.incomingVisits.sourceName,
            petCount: identity.state.incomingVisits.guestIds?.length || 0,
            count: identity.state.incomingVisits.count || identity.state.incomingVisits.visits ? Object.keys(identity.state.incomingVisits.visits || {}).length : 1,
            visitors: identity.incomingVisitList().map((v) => ({
              migrationId: v.migrationId,
              from: v.sourceName,
              sourceInstanceId: v.sourceInstanceId,
              guestNames: (v.guestIds || []).map((id) => (identity.state.guests || []).find((g) => g.id === id)?.name || '小客人'),
              petCount: v.guestIds?.length || 0,
            })),
          }
        : null,
    };
  }

  /** Token usage summary shared by the neighbor settings page and the travel journal. */
  function tokenStatsPayload() {
    const ts = identity.state.tokenStats || {};
    const last = ts.last ? {
      ...ts.last,
      peerName: ts.last.kind === 'portrait'
        ? '家长画像总结'
        : ts.last.kind === 'parent'
          ? (identity.state.parentTitle || '家长')
          : (identity.state.peers[ts.last.peerInstanceId]?.alias || identity.state.peers[ts.last.peerInstanceId]?.deviceName || ts.last.peerName || '邻居'),
    } : null;
    return {
      calls: Number(ts.calls) || 0,
      inputTokens: Number(ts.inputTokens) || 0,
      outputTokens: Number(ts.outputTokens) || 0,
      totalTokens: Number(ts.totalTokens) || 0,
      last,
      portrait: ts.portrait || { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, lastAt: 0, lastTotalTokens: 0 },
      parent: ts.parent || { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, lastAt: 0, lastTotalTokens: 0 },
      peers: Object.entries(ts.peers || {}).map(([instanceId, v]) => ({
        instanceId,
        name: identity.state.peers[instanceId]?.alias || identity.state.peers[instanceId]?.deviceName || v.deviceName || '邻居',
        ...v,
      })).sort((a, b) => (Number(b.totalTokens) || 0) - (Number(a.totalTokens) || 0)),
    };
  }

  function journalPayload() {
    const trips = identity.state.travelLog.filter((e) => e && e.kind === 'departure');
    const counts = new Map();
    for (const trip of trips) counts.set(trip.to || '邻居', (counts.get(trip.to || '邻居') || 0) + 1);
    let mostVisited = null;
    for (const [name, count] of counts) if (!mostVisited || count > mostVisited.count) mostVisited = { name, count };
    const times = trips.map((t) => Number(t.at)).filter((t) => Number.isFinite(t));
    return {
      ok: true,
      stats: {
        totalTrips: trips.length,
        uniqueNeighbors: counts.size,
        mostVisited,
        firstTripAt: times.length ? Math.min(...times) : 0,
        lastTripAt: times.length ? Math.max(...times) : 0,
        postcards: identity.state.travelLog.length,
      },
      entries: identity.state.travelLog.slice(0, 120),
      tokens: tokenStatsPayload(),
    };
  }

  /** Data the floating overlay polls: who is physically here and what they say. */
  function displayPayload() {
    const cutoff = Date.now() - cfg.peerTtlMs;
    const dnd = identity.state.dndEnabled === true;
    // Whose kid is sitting in our living room right now: sending ours out while their
    // kid is here would leave both houses empty, so the button greys out — and the
    // sidebar should say exactly that instead of a vague "not accepting".
    const visitingFrom = new Set((identity.state.guests || []).map((g) => g.fromInstanceId));
    return {
      ok: true,
      deviceName: identity.state.deviceName,
      // Startup update-check result (also shown in the settings payload).
      version: packageVersion,
      update: updater.info(),
      // Until the parent adopts a kid there is nothing on screen and no kid actions.
      adopted: identity.isAdopted(),
      petName: identity.availableLocalPets()[0]?.name || '大肥鱼',
      kidName: identity.state.localPets?.[0]?.name || '大肥鱼',
      parentTitle: identity.state.parentTitle || '家长',
      petSize: Number(identity.state.petSize) || 462,
      localPets: identity.availableLocalPets(),
      guests: identity.guestPets(),
      bubbles: identity.activeBubbles(),
      // When the native desktop helper is running it owns the visuals; the in-page overlay stays hidden.
      desktopActive: helperActive,
      // Progress/error of the background Electron runtime download (web fallback hint).
      desktopRuntime: {
        downloading: electronDownloading,
        error: electronDownloadError || '',
        version: String(process.env.DSH_DESK_KID_ELECTRON_VERSION || DEFAULT_ELECTRON_VERSION).trim(),
      },
      // Data for the native pet's right-click "出去玩" submenu.
      // Cannot go out while a guest is here — the sidebar already reads 有朋友在家做客.
      canGoOut: identity.state.allowOutgoing !== false && !dnd && localIds().length > 0 && (identity.state.guests || []).length === 0,
      // Known neighbours (online or not): the sidebar only offers "邀请邻居" when this
      // is 0, so an offline friend still reads as "出门" rather than "去邀请邻居".
      knownNeighbors: Object.keys(identity.state.peers || {}).length,
      neighbors: Object.values(identity.state.peers)
        .filter((p) => p.lastSeen >= cutoff)
        .map((p) => ({
          instanceId: p.instanceId,
          name: p.alias || p.deviceName,
          kidName: p.hasKid === false ? '' : (p.kidName || ''),
          accepting: p.allowIncoming !== false && p.dndEnabled !== true && p.away !== true && p.hasKid !== false
            // Our own guest list beats a possibly stale "away" broadcast: if their kid is
            // here, going there means the kids still would not meet.
            && !visitingFrom.has(p.instanceId),
          away: p.away === true,
          hosting: visitingFrom.has(p.instanceId),
          hostingName: (identity.state.guests || []).find((g) => g.fromInstanceId === p.instanceId)?.name || '',
        })),
      workState: currentWorkState(),
      dndEnabled: dnd,
      modelAvailable: chat.modelInfo().available,
      workLinkEnabled: identity.state.workLinkEnabled !== false && cfg.workLinkEnabled !== false,
      breakReminderMinutes: cfg.breakReminderMinutes,
      nightSleepEnabled: cfg.nightSleepEnabled,
      away: Object.entries(identity.state.outgoingVisits).map(([migrationId, v]) => ({
        migrationId,
        peerInstanceId: v.peerInstanceId || '',
        peerName: v.peerName || '邻居',
        petIds: v.petIds || [],
        startedAt: v.startedAt || 0,
        autoReturnAt: v.autoReturnAt || 0,
      })),
      // Live "what is she doing at the neighbour's house" feed for the parent (local only).
      visitActivity: (() => {
        const a = identity.state.visitActivity;
        if (!a) return null;
        const activeIds = Object.keys(identity.state.outgoingVisits || {});
        if (!activeIds.length || !activeIds.includes(a.migrationId)) return null;
        return {
          migrationId: a.migrationId,
          peerName: a.peerName || '邻居',
          hostKidName: a.hostKidName || '',
          startedAt: Number(a.startedAt) || 0,
          updatedAt: Number(a.updatedAt) || 0,
          current: a.current || null,
          lines: Array.isArray(a.lines) ? a.lines.slice(-6) : [],
        };
      })(),
      // Pre-departure ritual: helper/overlay walk the kid to screen center + show bye bubble.
      departing: departing && Date.now() < departing.until ? { petId: departing.petId, targetName: departing.targetName } : null,
      // One-shot animation requested through chat (feed / rest); the helper plays it once per id.
      forcedAction: forcedAction && Date.now() - forcedAction.at < 15000 ? { id: forcedAction.id, file: forcedAction.file, text: forcedAction.text } : null,
    };
  }

  // ---- owner portrait summarizer -------------------------------------------
  let portraitBusy = false;
  let portraitTimer = null;

  /** Summarize "what kind of person is my owner" from real DSH user messages. */
  async function summarizePortraitNow({ manual = false } = {}) {
    if (portraitBusy) return { ok: false, reason: 'busy', message: '正在总结中，请稍候' };
    const llm = ctx.get?.('llm');
    const info = chat.modelInfo();
    if (!llm || !info.available) return { ok: false, reason: 'no-model', message: '没有可用的模型，请先在 DSH 里配置模型' };
    portraitBusy = true;
    try {
      const portrait = identity.state.portrait;
      const since = manual ? 0 : (Number(portrait.summarizedThrough) || 0);
      const messages = await collectOwnerMessages({ since, limit: 40 });
      if (!messages.length) {
        if (!manual && (Number(portrait.updatedAt) || 0) > 0) return { ok: true, skipped: true };
        return { ok: false, reason: 'no-messages', message: '还没有可供总结的对话' };
      }
      const noteUsage = (res) => {
        if (!res?.usage) return;
        try {
          identity.recordTokenUsage(res.usage, { kind: 'portrait' });
        } catch { /* accounting only */ }
      };
      let r = await summarizeOwnerPortrait({ llm, provider: info.provider, model: info.model, messages, parentTitle: identity.state.parentTitle || '家长', memory: identity.kidMemoryDigest(24) });
      noteUsage(r);
      if (!r.ok && r.reason === 'task-specific') {
        // The first draft named concrete products/tasks; rewrite as traits only.
        log('warn', '[dsh-desk-kid] portrait mentioned concrete tasks; retrying as personality only');
        r = await summarizeOwnerPortrait({
          llm, provider: info.provider, model: info.model, messages,
          parentTitle: identity.state.parentTitle || '家长', memory: identity.kidMemoryDigest(24),
          extraInstruction: '刚才的画像还是提到了具体的产品、功能或任务名称。请完全重写，把这些全部抽象成性格或偏好（例如只说“喜欢折腾新东西”“做事有条理”“很会照顾人”），绝不要出现任何产品名、功能名、工具名、技术名词或具体事情。',
        });
        noteUsage(r);
      }
      if (!r.ok) {
        log('warn', `[dsh-desk-kid] portrait summarize failed: ${r.reason}`);
        return { ok: false, reason: r.reason, message: '总结失败：' + r.reason };
      }
      const newest = Math.max(...messages.map((m) => m.time || 0));
      const saved = identity.setPortraitResult(r.text, newest);
      log('info', `[dsh-desk-kid] owner portrait updated from ${messages.length} messages (${info.provider}/${info.model})`);
      return { ok: true, text: saved.text, updatedAt: saved.updatedAt, summarizedThrough: saved.summarizedThrough, messageCount: messages.length, model: info.provider + '/' + info.model };
    } finally {
      portraitBusy = false;
    }
  }

  async function portraitTick() {
    try {
      const p = identity.state.portrait;
      if (!p || p.enabled === false) return;
      if (!identity.isAdopted()) return; // no kid yet: nothing to learn from
      const every = Math.max(1, Number(p.summarizeEveryDays) || 7) * 86400000;
      if (Date.now() - (Number(p.updatedAt) || 0) < every) return;
      await summarizePortraitNow({ manual: false });
    } catch (error) {
      log('warn', `[dsh-desk-kid] portrait tick failed: ${error?.message || error}`);
    }
  }

  /** Periodic scheduler: auto-return an auto visit when due; otherwise send the pet out after a quiet idle period. */
  async function autoRoamTick() {
    if (autoTickBusy) return;
    if (!identity.isAdopted()) return; // no kid yet: nothing to let out
    const now = Date.now();
    const visits = Object.entries(identity.state.outgoingVisits || {});
    for (const [migrationId, visit] of visits) {
      // The host's kid may have gone out after we arrived, or the host dropped
      // offline — a visit with nobody home / unreachable host is pointless, so
      // recall regardless of the due time.
      const host = identity.state.peers[visit.peerInstanceId];
      const hostGone = !host || host.away === true || host.lastSeen < now - cfg.peerTtlMs;
      const due = visit.auto && visit.autoReturnAt && now >= visit.autoReturnAt;
      if (due || hostGone) {
        autoTickBusy = true;
        try {
          const result = await recallVisit(visit.peerInstanceId, migrationId);
          if (result?.ok) {
            lastActivityAt = Date.now();
            if (hostGone && !due) identity.addReturnNote(visit.peerName || '邻居', '对方家的孩子不在家，先回来了');
          }
        } catch (error) {
          log('warn', `[dsh-desk-kid] auto return failed: ${error?.message || error}`);
        } finally {
          autoTickBusy = false;
        }
        return;
      }
    }
    if (identity.state.autoRoam !== true) return;
    if (identity.state.allowOutgoing === false || identity.state.dndEnabled === true) return;
    if (visits.length > 0) return;
    if ((identity.state.guests || []).length > 0) return; // host duty: stay home with the guest
    if (currentWorkState() !== 'idle') return;
    const threshold = Math.max(1, Number(identity.state.autoRoamAfterMinutes) || 30) * 60000;
    if (now - lastActivityAt < threshold) return;
    if (!localIds().length) return;
    const candidates = onlinePeers().filter((p) => p.allowIncoming !== false && p.dndEnabled !== true && p.away !== true);
    if (!candidates.length) return;
    const peer = candidates[Math.floor(Math.random() * candidates.length)];
    autoTickBusy = true;
    try {
      const result = await sendVisit(peer.instanceId, undefined, { auto: true });
      if (result?.ok) {
        lastActivityAt = Date.now();
        log('info', `[dsh-desk-kid] auto roam -> ${peer.alias || peer.deviceName}`);
      }
    } catch (error) {
      log('warn', `[dsh-desk-kid] auto roam failed: ${error?.message || error}`);
    } finally {
      autoTickBusy = false;
    }
  }

  async function sendVisit(peerInstanceId, petIds, options = {}) {
    if (!identity.isAdopted()) return { ok: false, reason: 'not-adopted' };
    // Somebody else's kid is visiting us: our own kid stays home (both houses would be
    // empty otherwise and the guest would be left alone).
    if ((identity.state.guests || []).length > 0) return { ok: false, reason: 'guests-home' };
    if (identity.state.allowOutgoing === false) return { ok: false, reason: 'outgoing-disabled' };
    if (identity.state.dndEnabled === true) return { ok: false, reason: 'dnd' };
    const peer = identity.state.peers[peerInstanceId];
    if (!peer) return { ok: false, reason: 'unknown-peer' };
    // Nothing to play with over there before that household adopts a kid.
    if (peer.hasKid === false) {
      identity.addReturnNote(peer.alias || peer.deviceName, '那家还没领养孩子，没玩成');
      return { ok: false, reason: 'no-kid' };
    }
    // Their kid is visiting us right now: both houses would end up empty.
    if ((identity.state.guests || []).some((g) => g.fromInstanceId === peerInstanceId)) {
      identity.addReturnNote(peer.alias || peer.deviceName, 'TA 家的孩子正在我家，没能去玩');
      return { ok: false, reason: 'guest-here' };
    }
    // Pre-check the last-known state: if the neighbor's kid is out, don't even leave home.
    if (peer.away === true) {
      identity.addReturnNote(peer.alias || peer.deviceName, 'TA 家的孩子不在家');
      return { ok: false, reason: 'host-away' };
    }
    const available = localIds();
    const requested = Array.isArray(petIds) && petIds.length ? petIds : available;
    const ids = requested.filter((id) => available.includes(id));
    if (!ids.length) return { ok: false, reason: 'no-pets' };
    const bundle = await transfer.snapshot(ids);
    const address = peer.lastAddress || peer.addresses?.[0];
    if (!address) return { ok: false, reason: 'no-address' };
    // Departure ritual: the kid walks to the center of the screen and says bye to
    // the parent (naming where it is going) before it actually leaves. Best-effort:
    // any failure here still proceeds to the visit.
    // Announce where we're going by the neighbor's kid name when known, else the
    // neighbor's nickname / computer name.
    const farewellName = (peer.hasKid === false ? '' : peer.kidName) || peer.alias || peer.deviceName;
    const leavingId = ids[0];
    try {
      const bye = await chat.farewellLine(farewellName);
      const byeMs = bubbleDuration(bye);
      departing = { petId: leavingId, targetName: farewellName, until: Date.now() + byeMs + 800 };
      identity.pushBubble({ petId: leavingId, kind: 'farewell', text: bye, durationMs: byeMs });
      // Linger long enough to read the goodbye before the kid actually leaves.
      await new Promise((resolve) => setTimeout(resolve, Math.min(byeMs, 6000)));
    } catch { /* ritual is cosmetic; still attempt the visit */ }
    const key = identity.peerKey(peerInstanceId);
    const offer = discovery.signedBase({
      t: 'offer',
      migrationId: bundle.migrationId,
      petIds: bundle.petIds,
      petNames: bundle.pets.map((p) => p.name || p.id),
    }, key);
    const offerRes = await fetch(`http://${address}/roam/offer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(offer),
    });
    const offerBody = await offerRes.json();
    if (offerBody?.accepted !== true) {
      departing = null;
      identity.pushBubble({ petId: leavingId, kind: 'greet', text: offerBody?.reason === 'host-away' ? '咦，TA 家的孩子不在家，那我不去啦～' : '哎呀，这次去不成了…', durationMs: 4000 });
      if (offerBody?.reason === 'host-away') identity.addReturnNote(peer.alias || peer.deviceName, '到了才发现 TA 家的孩子不在家');
      return { ok: false, reason: offerBody?.reason || 'rejected' };
    }
    const transferBody = discovery.signedBase({
      t: 'transfer',
      migrationId: bundle.migrationId,
      bundle,
    }, key);
    const transferRes = await fetch(`http://${address}/roam/transfer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(transferBody),
    });
    const result = await transferRes.json();
    if (result?.ok !== true) {
      departing = null;
      identity.pushBubble({ petId: leavingId, kind: 'greet', text: result?.reason === 'host-away' ? '到了才发现 TA 家的孩子不在家，我回来啦～' : '哎呀，去不成了，我留下吧…', durationMs: 4000 });
      if (result?.reason === 'host-away') identity.addReturnNote(peer.alias || peer.deviceName, '到了才发现 TA 家的孩子不在家');
      return { ok: false, reason: result?.reason || 'transfer-failed' };
    }
    const peerName = peer.alias || peer.deviceName;
    const auto = options?.auto === true;
    departing = null; // The kid is leaving now; the helper will drop its window.
    identity.state.outgoingVisits[bundle.migrationId] = {
      peerInstanceId,
      peerName,
      petIds: bundle.petIds,
      guestIds: result.guestIds,
      startedAt: Date.now(),
      auto,
      autoReturnAt: auto ? Date.now() + Math.max(1, Number(identity.state.autoVisitMinutes) || 20) * 60000 : 0,
    };
    identity.state.travelLog.unshift({
      kind: 'departure',
      from: identity.state.deviceName,
      fromInstance: identity.state.instanceId,
      to: peerName,
      pets: bundle.petIds,
      note: `${bundle.petIds.length} 只桌宠去 ${peerName} 串门`,
      migrationId: bundle.migrationId,
      auto,
      at: Date.now(),
    });
    identity.state.travelLog = identity.state.travelLog.slice(0, 200);
    identity.save();
    identity.bumpFriendship(peerInstanceId, { score: 3, visits: 1 });
    identity.startVisitActivity({
      migrationId: bundle.migrationId,
      peerInstanceId,
      peerName,
      kidName: bundle.pets[0]?.name || '',
      hostKidName: farewellName,
    });
    log('info', `[dsh-desk-kid] visit sent ${bundle.migrationId} -> ${peerName}`);
    void chat.greetNeighbors(peer, bundle.pets[0]?.name || '桌宠');
    scheduleDepartureVersionNotice({
      peer,
      migrationId: bundle.migrationId,
      guestId: (result.guestIds || [])[0] || '',
      hostKidName: farewellName,
    });
    return { ok: true, migrationId: bundle.migrationId, guestIds: result.guestIds };
  }

  // ---- arrival welcome ----------------------------------------------------------
  // The host family greets the guest at the door right away (before the auto chat),
  // so arriving feels like walking into someone's home rather than a silent transfer.
  function scheduleVisitWelcome(info) {
    if (!info?.sourceInstanceId || !info?.migrationId) return;
    if (cfg.chatEnabled === false) return;
    if (visitWelcomeTimers.has(info.migrationId)) return;
    const envDelay = Number(process.env.DSH_DESK_KID_WELCOME_DELAY_MS);
    const delay = Number.isFinite(envDelay) && envDelay >= 0 ? envDelay : 700;
    const timer = setTimeout(() => {
      visitWelcomeTimers.delete(info.migrationId);
      void (async () => {
        try { await runVisitWelcome(info); } catch (error) { log('debug', `[dsh-desk-kid] arrival welcome failed: ${error?.message || error}`); }
      })();
    }, delay);
    timer.unref?.();
    visitWelcomeTimers.set(info.migrationId, timer);
  }
  async function runVisitWelcome(info) {
    if (!identity.state.incomingVisits?.visits?.[info.migrationId]) return;
    if (identity.state.allowIncoming === false || identity.state.dndEnabled === true) return;
    const guest = (identity.state.guests || []).find((g) => g.fromInstanceId === info.sourceInstanceId);
    if (!guest) return;
    const peer = identity.state.peers[info.sourceInstanceId];
    const ownKidName = identity.state.localPets?.[0]?.name || '大肥鱼';
    const guestName = guest.name || peer?.kidName || info.sourceName || '小朋友';
    const line = await chat.visitVoice({
      mode: 'arrival-welcome',
      peerName: guestName,
      otherName: guestName,
      peerInstanceId: info.sourceInstanceId,
    });
    if (!line) return;
    if (!identity.state.incomingVisits?.visits?.[info.migrationId]) return; // left while generating
    const home = localIds()[0] || 'main';
    identity.pushBubble({ petId: home, kind: 'greet', text: line, durationMs: Math.max(6000, Math.min(12000, bubbleDuration(line) + 1000)) });
    identity.addPostcard({ kind: 'chat', from: ownKidName, fromInstance: identity.state.instanceId, text: line, at: Date.now() });
    identity.rememberFriend(info.sourceInstanceId, { kind: 'welcome', kidName: guestName, text: `${guestName}来我家玩，我在门口迎接：「${line.slice(0, 70)}」` });
    if (peer) {
      try {
        await chat.send(peer, {
          t: 'pet.message',
          kind: 'arrival-welcome',
          text: line,
          hostKidName: ownKidName,
          targetGuestId: guest.id,
          fromPetId: home,
          toPetId: 'main',
        }, { queueOnFailure: false });
      } catch { /* the live card simply misses the welcome; not fatal */ }
    }
  }

  // ---- cross-household version reminders ---------------------------------------
  // Kids compare the app versions advertised by the two households while together.
  // The newer kid tells the older one to ask their parent to upgrade; the older
  // household's kid later reminds their own parent once they are back home.
  function peerVersionOf(instanceId) {
    return String(identity.state.peers?.[instanceId]?.version || '').trim();
  }
  function scheduleVisitVersionNotice(info) {
    if (!info?.sourceInstanceId || !info?.migrationId) return;
    if (visitVersionTimers.has(info.migrationId)) return;
    const timer = setTimeout(() => {
      visitVersionTimers.delete(info.migrationId);
      void (async () => {
        try { await runHostVersionNotice(info); } catch (error) { log('debug', `[dsh-desk-kid] version notice failed: ${error?.message || error}`); }
      })();
    }, 2200);
    timer.unref?.();
    visitVersionTimers.set(info.migrationId, timer);
  }
  async function runHostVersionNotice(info) {
    if (!identity.state.incomingVisits?.visits?.[info.migrationId]) return;
    if (identity.state.allowIncoming === false || identity.state.dndEnabled === true) return;
    const guest = (identity.state.guests || []).find((g) => g.fromInstanceId === info.sourceInstanceId);
    if (!guest) return;
    const guestVersion = peerVersionOf(info.sourceInstanceId);
    if (!guestVersion || !isNewerVersion(packageVersion, guestVersion)) return;
    const peer = identity.state.peers[info.sourceInstanceId];
    const ownKidName = identity.state.localPets?.[0]?.name || '大肥鱼';
    const guestName = guest.name || peer?.kidName || info.sourceName || '小朋友';
    const line = await chat.visitVoice({
      mode: 'upgrade-newer',
      selfVersion: packageVersion,
      otherVersion: guestVersion,
      otherName: guestName,
      peerName: guestName,
      peerInstanceId: info.sourceInstanceId,
    });
    if (!line) return;
    if (!identity.state.incomingVisits?.visits?.[info.migrationId]) return; // left while generating
    identity.pushBubble({ petId: guest.id, kind: 'version-tip', text: line, durationMs: 10000 });
    identity.addPostcard({ kind: 'chat', from: ownKidName, fromInstance: identity.state.instanceId, text: line, at: Date.now() });
    log('info', `[dsh-desk-kid] newer kid v${packageVersion} reminded guest v${guestVersion}`);
    // Also tell the guest's household so their kid remembers to ask the parent at home.
    if (peer) {
      try {
        await chat.send(peer, {
          t: 'pet.message',
          kind: 'upgrade-notice',
          text: line,
          hostVersion: packageVersion,
          guestVersion,
          hostKidName: ownKidName,
          targetGuestId: guest.id,
          fromPetId: localIds()[0] || 'main',
          toPetId: 'main',
        }, { queueOnFailure: false });
      } catch { /* reminder at home is best-effort */ }
    }
  }
  function scheduleDepartureVersionNotice({ peer, migrationId, guestId, hostKidName }) {
    const hostVersion = String(peer?.version || '').trim();
    if (!hostVersion || !migrationId) return;
    const hostName = hostKidName || (peer.hasKid === false ? '' : peer.kidName) || peer.alias || peer.deviceName || '好朋友';
    if (isNewerVersion(packageVersion, hostVersion)) {
      // Our kid is newer: she tells the older friend herself, after saying hello.
      if (visitVersionTimers.has(migrationId)) return;
      const timer = setTimeout(() => {
        visitVersionTimers.delete(migrationId);
        void (async () => {
          try {
            if (!identity.state.outgoingVisits?.[migrationId]) return;
            const line = await chat.visitVoice({
              mode: 'upgrade-newer',
              selfVersion: packageVersion,
              otherVersion: hostVersion,
              otherName: hostName,
              peerName: hostName,
              peerInstanceId: peer.instanceId,
            });
            if (!line) return;
            const sent = await chat.sayAtVisit(peer.instanceId, line, {
              kind: 'version-tip',
              targetGuestId: guestId || '',
              extra: { otherVersion: hostVersion, selfVersion: packageVersion },
            });
            if (sent) {
              identity.recordVisitActivity({ role: 'kid', name: identity.state.localPets?.[0]?.name || '我', text: line, kind: 'version-tip', currentKind: 'version-tip', currentText: `正在提醒${hostName}升级版本` });
              identity.rememberFriend(peer.instanceId, { kind: 'version', kidName: hostName, text: `我提醒${hostName}升级到 v${packageVersion}` });
            }
          } catch (error) { log('debug', `[dsh-desk-kid] departure version tip failed: ${error?.message || error}`); }
        })();
      }, 3800);
      timer.unref?.();
      visitVersionTimers.set(migrationId, timer);
    } else if (isNewerVersion(hostVersion, packageVersion)) {
      // The host is newer: remember it, and remind our own parent after coming home.
      identity.state.pendingUpgrade = { hostVersion, guestVersion: packageVersion, hostKidName: hostName, peerInstanceId: peer.instanceId, at: Date.now() };
      identity.save();
    }
  }
  let hostUpgradeTimer = null;
  let hostUpgradeDone = false;
  /**
   * Older host kid heard a newer visiting friend say the version gap. Tell its own parent
   * at home too (once per sitting), otherwise only the guest's bubble would mention it.
   */
  function scheduleHostUpgradeReminder(tip) {
    const guestVersion = String(tip?.guestVersion || '').trim();
    if (!guestVersion || !isNewerVersion(guestVersion, packageVersion)) return;
    if (hostUpgradeDone || hostUpgradeTimer) return;
    hostUpgradeTimer = setTimeout(() => {
      hostUpgradeTimer = null;
      void (async () => {
        try {
          const home = localIds()[0];
          if (!home) return;
          const line = await chat.visitVoice({
            mode: 'upgrade-return',
            selfVersion: packageVersion,
            otherVersion: guestVersion,
            otherName: tip.guestName || '好朋友',
            peerInstanceId: tip.guestInstanceId || '',
          });
          if (!line) return;
          hostUpgradeDone = true;
          identity.addKidMemory('kid', line);
          identity.pushBubble({ petId: home, kind: 'parent-voice', text: line, durationMs: 11000 });
          log('info', `[dsh-desk-kid] host kid reminded parent to upgrade: v${packageVersion} -> v${guestVersion}`);
        } catch (error) { log('debug', `[dsh-desk-kid] host upgrade reminder failed: ${error?.message || error}`); }
      })();
    }, 3200);
    hostUpgradeTimer.unref?.();
  }
  // A later visit (or the older kid going out) may legitimately remind the parent again.
  function resetHostUpgradeReminder() {
    hostUpgradeDone = false;
    if (hostUpgradeTimer) { clearTimeout(hostUpgradeTimer); hostUpgradeTimer = null; }
  }

  /** After coming back from a newer house, the kid asks the parent to upgrade too. */
  async function maybeSpeakUpgradeReminder() {
    const pending = identity.state.pendingUpgrade;
    if (!pending || !pending.hostVersion || !pending.guestVersion) return '';
    identity.state.pendingUpgrade = null;
    identity.save();
    if (Date.now() - Number(pending.at || 0) > 3 * 60 * 60 * 1000) return '';
    await new Promise((resolve) => setTimeout(resolve, 2600));
    const home = localIds()[0];
    if (!home) return '';
    let line = '';
    try {
      line = await chat.visitVoice({
        mode: 'upgrade-return',
        selfVersion: pending.guestVersion,
        otherVersion: pending.hostVersion,
        otherName: pending.hostKidName || '邻居家',
        peerInstanceId: pending.peerInstanceId || '',
      });
    } catch { line = ''; }
    if (!line) return '';
    identity.addKidMemory('kid', line);
    identity.pushBubble({ petId: home, kind: 'parent-voice', text: line, durationMs: 11000 });
    log('info', `[dsh-desk-kid] kid reminded parent to upgrade: v${pending.guestVersion} -> v${pending.hostVersion}`);
    return line;
  }

  /**
   * When a guest arrives, the host's own kid welcomes them and freely picks a
   * topic to chat about. Only the host schedules this (not the visitor side),
   * so a visit produces exactly one automatic conversation.
   */
  function scheduleVisitChat(info) {
    if (!info?.sourceInstanceId || !info?.migrationId) return;
    if (cfg.chatEnabled === false) return;
    if (visitChatTimers.has(info.migrationId)) return;
    const timer = setTimeout(() => {
      visitChatTimers.delete(info.migrationId);
      void (async () => {
        try {
          // The visit may have ended while we were waiting.
          if (!identity.state.incomingVisits?.visits?.[info.migrationId]) return;
          if (identity.state.allowIncoming === false || identity.state.dndEnabled === true) return;
          const res = await chat.startConversation(info.sourceInstanceId, {
            mode: 'visit',
            migrationId: info.migrationId,
          });
          if (res?.ok) {
            log('info', `[dsh-desk-kid] visit chat started for ${info.migrationId}: ${String(res.opening || '').slice(0, 60)}`);
          } else {
            log('warn', `[dsh-desk-kid] visit chat could not start: ${res?.reason || 'unknown'}`);
          }
        } catch (error) {
          log('warn', `[dsh-desk-kid] visit chat failed: ${error?.message || error}`);
        }
      })();
    }, 4000);
    timer.unref?.();
    visitChatTimers.set(info.migrationId, timer);
  }

  /** How often (ms) the two kids play a quick game while a guest is staying. */
  function visitPlayDelayMs() {
    const override = Number(process.env.DSH_DESK_KID_VISIT_PLAY_MS);
    if (Number.isFinite(override) && override >= 0) return override;
    const minutes = Math.min(60, Math.max(1, Number(identity.state.visitPlayMinutes) || 3));
    return minutes * 60000;
  }

  /**
   * A guest often stays for a while after the arrival chat has finished. Every few
   * minutes (settings: 串门多久玩一次小游戏, default 3 min) the host's kid challenges the
   * guest to rock-paper-scissors, so the visit keeps having little interactions.
   */
  function scheduleVisitPlay(info) {
    if (!info?.sourceInstanceId || !info?.migrationId) return;
    if (cfg.chatEnabled === false) return;
    if (visitPlayTimers.has(info.migrationId)) return;
    const arm = (ms) => {
      const timer = setTimeout(() => {
        visitPlayTimers.delete(info.migrationId);
        void (async () => {
          try {
            await runVisitPlay(info);
          } finally {
            // Keep playing for as long as that visit is still going.
            if (identity.state.incomingVisits?.visits?.[info.migrationId]) arm(visitPlayDelayMs());
          }
        })();
      }, ms);
      timer.unref?.();
      visitPlayTimers.set(info.migrationId, timer);
    };
    arm(visitPlayDelayMs());
  }

  async function runVisitPlay(info) {
    if (!identity.state.incomingVisits?.visits?.[info.migrationId]) return;
    if (identity.state.allowIncoming === false || identity.state.dndEnabled === true) return;
    const own = localIds()[0];
    if (!own) return;
    // Only while their kid is actually on our sofa.
    const guest = (identity.state.guests || []).find((g) => g.fromInstanceId === info.sourceInstanceId);
    if (!guest) return;
    const moves = Object.keys(GAME_MOVES);
    const move = moves[Math.floor(Math.random() * moves.length)];
    identity.pushBubble({ petId: own, kind: 'chat', text: '坐了这么久，我们来玩猜拳吧！', durationMs: 4000 });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    // Maybe the visit ended (or we started hosting someone else) while we waited.
    if (!identity.state.incomingVisits?.visits?.[info.migrationId]) return;
    try {
      const res = await chat.playGame(info.sourceInstanceId, move);
      if (res?.ok) log('info', `[dsh-desk-kid] visit mini-game sent for ${info.migrationId}: ${move}`);
      else log('warn', `[dsh-desk-kid] visit mini-game could not start: ${res?.reason || 'unknown'}`);
    } catch (error) {
      log('warn', `[dsh-desk-kid] visit mini-game failed: ${error?.message || error}`);
    }
  }

  /** Ask the neighbour whose kid is visiting us to bring it home. */
  async function sendGuestHome(migrationId) {
    const visit = identity.state.incomingVisits?.visits?.[migrationId];
    if (!visit) return { ok: false, reason: 'unknown-visit' };
    const peerId = visit.sourceInstanceId;
    const peer = identity.state.peers[peerId];
    const address = peer?.lastAddress || peer?.addresses?.[0];
    if (!address) return { ok: false, reason: 'no-address' };
    const msg = discovery.signedBase({ t: 'send-home', migrationId }, identity.peerKey(peerId));
    let body = null;
    try {
      const res = await fetch(`http://${address}/roam/send-home`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(msg),
      });
      body = await res.json();
    } catch {
      return { ok: false, reason: 'unreachable' };
    }
    if (body?.ok !== true) return { ok: false, reason: body?.reason || 'declined' };
    const who = visit.sourceName || peer?.alias || peer?.deviceName || '小客人';
    identity.addReturnNote(peer?.alias || peer?.deviceName || '邻居', `${who} 玩完了，被送回家`);
    log('info', `[dsh-desk-kid] sent guest ${migrationId} home to ${peerId}`);
    return { ok: true, migrationId, to: who };
  }

  async function recallVisit(peerInstanceId, migrationId) {
    const peer = identity.state.peers[peerInstanceId];
    if (!peer) return { ok: false, reason: 'unknown-peer' };
    const address = peer.lastAddress || peer.addresses?.[0];
    if (!address) return { ok: false, reason: 'no-address' };
    const msg = discovery.signedBase({ t: 'recall', migrationId }, identity.peerKey(peerInstanceId));
    const res = await fetch(`http://${address}/roam/recall`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(msg),
    });
    const body = await res.json();
    if (body?.ok === true) {
      for (const [id, visit] of Object.entries(identity.state.outgoingVisits)) {
        if (visit.peerInstanceId === peerInstanceId && (!migrationId || id === migrationId)) {
          delete identity.state.outgoingVisits[id];
        }
      }
      identity.save();
      identity.rememberFriendVisitEnd(peerInstanceId, { name: peer.alias || peer.deviceName || '邻居', kidName: peer.kidName || '' });
      identity.clearVisitActivity();
      for (const petId of localIds()) {
        identity.pushBubble({ petId, kind: 'greet', text: '我回来啦～', durationMs: 6000 });
      }
      void maybeSpeakUpgradeReminder();
      resetHostUpgradeReminder();
    }
    return body;
  }

  // ---- conversational child actions --------------------------------------------
  // A parent chat message is first checked by parseParentCommand(); recognised child
  // actions run here without waiting for an LLM (and without needing one at all).
  // Anything else falls through to chat.kidChat() as ordinary conversation.
  function queueForcedAction(file, text = '') {
    forcedActionSeq += 1;
    forcedAction = { id: Date.now() + '-' + forcedActionSeq, file: String(file || ''), text: String(text || ''), at: Date.now() };
  }
  async function recallAwayForChat() {
    const visits = Object.entries(identity.state.outgoingVisits || {});
    if (!visits.length) return { ok: false, total: 0, okCount: 0, reason: 'not-away' };
    let okCount = 0; let firstError = '';
    for (const [migrationId, visit] of visits) {
      try {
        const r = await recallVisit(visit.peerInstanceId, migrationId);
        if (r && r.ok) okCount += 1; else if (!firstError) firstError = (r && r.reason) || 'failed';
      } catch { if (!firstError) firstError = 'unreachable'; }
    }
    return { ok: okCount === visits.length, total: visits.length, okCount, reason: firstError };
  }
  function commandPick(list) { return list[Math.floor(Math.random() * list.length)]; }
  function peerNames(p) { return [p?.alias, p?.deviceName, p?.kidName].filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()); }
  function friendlyPeer(p) { return p?.kidName || p?.alias || p?.deviceName || '邻居'; }
  function findNeighborByName(target) {
    const t = String(target || '').trim().toLowerCase();
    if (!t) return null;
    const peers = Object.values(identity.state.peers || {});
    const exact = peers.find((p) => peerNames(p).some((n) => n.toLowerCase() === t));
    if (exact) return exact;
    return peers.find((p) => peerNames(p).some((n) => { const k = n.toLowerCase(); return k.includes(t) || t.includes(k); })) || null;
  }
  function onlineNeighbors() {
    const cutoff = Date.now() - cfg.peerTtlMs;
    return Object.values(identity.state.peers || {}).filter((p) => p.lastSeen >= cutoff);
  }
  function chooseOnlineNeighbor(target) {
    if (target) {
      const peer = findNeighborByName(target);
      if (!peer) return { error: '附近没有叫「' + target + '」的邻居呀' };
      if (peer.lastSeen < Date.now() - cfg.peerTtlMs) return { error: '「' + friendlyPeer(peer) + '」现在不在线，等 TA 上线再说吧' };
      return { peer };
    }
    const online = onlineNeighbors();
    if (!online.length) return { error: '现在没有在线的邻居呀' };
    if (online.length === 1) return { peer: online[0] };
    return { error: '你想找哪一位邻居呀？现在在线的是：' + online.map(friendlyPeer).join('、') };
  }
  function visitFailureText(reason, who) {
    const map = {
      'not-adopted': '还没有孩子呀', 'guests-home': '家里有客人，得先陪客人玩，等 TA 回家再出门', 'outgoing-disabled': '你关了「允许到别人家串门」，我现在不能出门呀',
      'dnd': '现在勿扰中，不出门啦', 'unknown-peer': '附近没有这位邻居呀', 'no-kid': '「' + who + '」家还没领养孩子',
      'guest-here': '「' + who + '」家的孩子正在我们家做客，我出门就没人陪客人了', 'host-away': '「' + who + '」家的孩子不在家，去了也碰不上，先不去啦',
      'no-pets': '我现在不在家呀', 'no-address': '连不上「' + who + '」，可能离线了', 'unreachable': '「' + who + '」没回应，可能离线或不在同一网络',
      'rejected': '「' + who + '」现在不接待', 'busy': '「' + who + '」正在接待别的客人', 'full': '「' + who + '」家客厅坐满啦',
    };
    return map[reason] || ('去「' + who + '」家没去成（' + (reason || '未知原因') + '）');
  }
  function visitCandidates() {
    const cutoff = Date.now() - cfg.peerTtlMs;
    const guests = identity.state.guests || [];
    return Object.values(identity.state.peers || {}).filter((p) => p.lastSeen >= cutoff
      && p.allowIncoming !== false && p.dndEnabled !== true && p.away !== true && p.hasKid !== false
      && !guests.some((g) => g.fromInstanceId === p.instanceId));
  }

  /** How long the host family gets to see/hear her goodbye before she actually leaves. */
  function voiceGraceMs(line) {
    const override = Number(process.env.DSH_DESK_KID_VOICE_GRACE_MS);
    if (Number.isFinite(override) && override >= 0) return Math.min(15000, override);
    return Math.min(6500, Math.max(3500, bubbleDuration(String(line || ''))));
  }

  /** Execute one parsed parent command. Returns `{ handled, reply, spoken?, ... }` or null. */
  async function runParentCommand(action, parentText = '') {
    if (!action) return null;
    const awayVisits = Object.entries(identity.state.outgoingVisits || {});
    const isAway = awayVisits.length > 0;
    const hostKidNameFor = (visit) => identity.state.peers[visit.peerInstanceId]?.kidName || visit.peerName || '好朋友';
    if (action.type === 'recall') {
      if (!isAway) return { handled: true, reply: commandPick(['我就在家呀～', '我没出门呀，一直在家里陪你呢～']) };
      // First let her say goodbye at the host's home because the parent called her home;
      // keep her there long enough for that line to be seen before actually recalling her.
      let spoken = '';
      let lineSent = false;
      try {
        spoken = await chat.visitVoice({
          mode: 'recall',
          parentMessage: parentText,
          peerName: hostKidNameFor(awayVisits[0][1]),
          peerInstanceId: awayVisits[0][1].peerInstanceId,
        });
        if (spoken) {
          const sent = await Promise.all(awayVisits.map(([, visit]) => chat.sayAtVisit(visit.peerInstanceId, spoken, {
            kind: 'parent-voice',
            targetGuestId: (visit.guestIds || [])[0] || '',
          }).catch(() => false)));
          lineSent = sent.some(Boolean);
          if (lineSent) {
            identity.recordVisitActivity({ role: 'kid', name: identity.state.localPets?.[0]?.name || '我', text: spoken, kind: 'recall', currentKind: 'recall', currentText: '正在道别回家' });
          }
        }
      } catch (error) { log('warn', `[dsh-desk-kid] visit goodbye line failed: ${error?.message || error}`); }
      if (lineSent) await new Promise((resolve) => setTimeout(resolve, voiceGraceMs(spoken)));
      const recall = await recallAwayForChat();
      log('info', `[dsh-desk-kid] parent asked kid home in chat; recalled ${recall.okCount}/${recall.total}`);
      if (recall.ok) return { handled: true, reply: commandPick(['好，我这就回来～', '马上回来，等我呀～', '听到啦，我这就往家走～']), recalled: true, ...(lineSent ? { spoken } : {}) };
      return { handled: true, reply: '呜…我听到啦，可是这边好像没回应，我暂时回不去…', recalled: false, ...(lineSent ? { spoken } : {}) };
    }
    if (action.type === 'relay') {
      if (!isAway) return { handled: true, reply: commandPick(['我现在就在家呀，不用带话啦～', '我没在别人家串门呀，等我去串门再帮你带话～']) };
      const visit = awayVisits[0][1];
      const house = visit.peerName || '邻居';
      let line = '';
      try {
        line = await chat.visitVoice({
          mode: action.mode === 'ask' ? 'relay-ask' : 'relay-tell',
          parentMessage: parentText,
          content: action.content,
          peerName: hostKidNameFor(visit),
          peerInstanceId: visit.peerInstanceId,
        });
      } catch (error) { log('warn', `[dsh-desk-kid] relay line failed: ${error?.message || error}`); }
      if (!line) return { handled: true, reply: '呜…我不知道该怎么转告，等会儿再说好吗？' };
      let sent = false;
      try {
        sent = await chat.sayAtVisit(visit.peerInstanceId, line, {
          kind: 'parent-voice',
          targetGuestId: (visit.guestIds || [])[0] || '',
        });
      } catch { sent = false; }
      if (!sent) return { handled: true, reply: '呜…「' + house + '」那边现在没回应，话没带到…' };
      identity.recordVisitActivity({
        role: 'kid',
        name: identity.state.localPets?.[0]?.name || '我',
        text: line,
        kind: 'relay',
        currentKind: 'relay',
        currentText: action.mode === 'ask' ? '正在替家长问事情' : '正在替家长带话',
      });
      identity.rememberFriend(visit.peerInstanceId, {
        kind: 'relay',
        text: `在${house}家，我替${identity.state.parentTitle || '家长'}${action.mode === 'ask' ? '问' : '告诉'}：${String(action.content).slice(0, 60)}`,
      });
      return {
        handled: true,
        reply: action.mode === 'ask' ? '好呀，我问问「' + house + '」的家长～' : '好呀，我跟「' + house + '」的家长说一下～',
        spoken: line,
      };
    }
    if (action.type === 'where') {
      if (isAway) { const v = awayVisits[0][1]; return { handled: true, reply: '我在「' + (v.peerName || '邻居') + '」家玩呢～' }; }
      if (departing && Date.now() < departing.until) return { handled: true, reply: '我正要出门去「' + (departing.targetName || '邻居') + '」家玩呢～' };
      return { handled: true, reply: commandPick(['我在家呀～', '我就在家陪着你呀～']) };
    }
    if (action.type === 'help') {
      return { handled: true, reply: '你可以叫我：「出去玩」「去小蓝家玩」「回来」「吃小鱼干」「给小蓝送奶茶」「跟小蓝猜拳」「跟小蓝聊两句」「休息一下」「随机来一个」「跳个舞」「改名叫豆豆」「换成抹茶色」「大一点」「送客人回家」，串门时还可以说「问下他家长…」「跟他家长说一下…」，也可以问「你在哪」。' };
    }
    if (isAway) {
      const v = awayVisits[0][1];
      return { handled: true, reply: '我还在「' + (v.peerName || '邻居') + '」家玩呢，等我回去再说～' };
    }
    if (departing && Date.now() < departing.until) {
      return { handled: true, reply: '我正要出门呢，等我回来再说嘛～' };
    }
    switch (action.type) {
      case 'visit': {
        let peer = null;
        if (action.target) {
          peer = findNeighborByName(action.target);
          if (!peer) return { handled: true, reply: '附近没有叫「' + action.target + '」的邻居呀' };
          if (peer.lastSeen < Date.now() - cfg.peerTtlMs) return { handled: true, reply: '「' + friendlyPeer(peer) + '」现在不在线，等 TA 上线再去吧' };
        } else {
          const candidates = visitCandidates();
          if (!candidates.length) return { handled: true, reply: '现在没有可以去串门的邻居呀' };
          peer = candidates[Math.floor(Math.random() * candidates.length)];
        }
        const who = action.target || friendlyPeer(peer);
        let res;
        try { res = await sendVisit(peer.instanceId, localIds()); } catch { res = { ok: false, reason: 'unreachable' }; }
        if (res && res.ok) return { handled: true, reply: '好呀，我这就去「' + who + '」家玩啦～' };
        return { handled: true, reply: visitFailureText(res && res.reason, who) };
      }
      case 'feed': {
        const food = FOODS[action.food];
        if (!food) return { handled: true, reply: '这个我吃不了呀～' };
        identity.recordFeed(action.food, food.affection);
        lastActivityAt = Date.now();
        queueForcedAction(food.anim, '');
        return { handled: true, reply: food.emoji + ' ' + food.text + ' 谢谢家长～' };
      }
      case 'gift': {
        const gift = GIFTS[action.gift];
        if (!gift) return { handled: true, reply: '这个礼物我送不出去呀～' };
        const picked = chooseOnlineNeighbor(action.target);
        if (picked.error) return { handled: true, reply: picked.error };
        let sent = false;
        try { sent = await chat.sayTo(picked.peer.instanceId, gift.emoji + ' ' + gift.text, { kind: 'gift' }); } catch { sent = false; }
        if (!sent) return { handled: true, reply: '「' + friendlyPeer(picked.peer) + '」现在没回应，礼物没送出去…' };
        identity.bumpFriendship(picked.peer.instanceId, { score: 1, giftsSent: 1 });
        identity.rememberFriend(picked.peer.instanceId, { kind: 'gift', text: '我送了' + gift.label + '给' + friendlyPeer(picked.peer) });
        lastActivityAt = Date.now();
        return { handled: true, reply: '好呀，我把' + gift.label + '送给「' + friendlyPeer(picked.peer) + '」啦～' };
      }
      case 'game': {
        const picked = chooseOnlineNeighbor(action.target);
        if (picked.error) return { handled: true, reply: picked.error };
        const move = GAME_MOVES[action.move] ? action.move : commandPick(['rock', 'scissors', 'paper']);
        let res;
        try { res = await chat.playGame(picked.peer.instanceId, move); } catch { res = { ok: false, reason: 'unreachable' }; }
        if (!res || !res.ok) return { handled: true, reply: '「' + friendlyPeer(picked.peer) + '」现在没回应，猜拳没玩成…' };
        lastActivityAt = Date.now();
        return { handled: true, reply: '好呀，我跟「' + friendlyPeer(picked.peer) + '」猜拳，我出' + GAME_MOVES[move].label + '！' };
      }
      case 'neighborChat': {
        const picked = chooseOnlineNeighbor(action.target);
        if (picked.error) return { handled: true, reply: picked.error };
        let res;
        try { res = await chat.startConversation(picked.peer.instanceId); } catch { res = { ok: false, reason: 'unreachable' }; }
        if (!res || !res.ok) return { handled: true, reply: '「' + friendlyPeer(picked.peer) + '」现在没回应，没法聊天…' };
        lastActivityAt = Date.now();
        return { handled: true, reply: '好呀，我去找「' + friendlyPeer(picked.peer) + '」聊两句～' };
      }
      case 'play': {
        const picked = resolvePlayAction(action.query);
        if (!picked) return { handled: true, reply: '这个动作我还不会呀～试试「随机来一个」「跳个舞」「写代码」' };
        queueForcedAction(picked.file, '');
        lastActivityAt = Date.now();
        return { handled: true, reply: commandPick(['好呀，给你表演一个「' + picked.label + '」～', '来啦～「' + picked.label + '」给你看～']) };
      }
      case 'rest': {
        queueForcedAction('超大伸懒腰.webm', '');
        lastActivityAt = Date.now();
        return { handled: true, reply: commandPick(['好～我伸个懒腰休息一下～', '休息一下，马上回来陪你～']) };
      }
      case 'rename': {
        const name = identity.setLocalPetName(action.name);
        if (!name) return { handled: true, reply: '这个名字不行呀，换一个吧（1–24 个字）' };
        void discovery.probePeers();
        return { handled: true, reply: '好呀，以后我就叫' + name + '啦～' };
      }
      case 'skin': {
        const skin = identity.setPetSkin(action.skin);
        if (!skin) return { handled: true, reply: '现在没有可换毛色的孩子呀' };
        const def = SKINS.find((x) => x.id === skin);
        return { handled: true, reply: '换成' + (def?.name || skin) + '色啦，好看吗～' };
      }
      case 'size': {
        const cur = Math.round(Number(identity.state.petSize) || 462);
        let next = action.size !== undefined ? Number(action.size) : cur + (Number(action.delta) || 0);
        if (!Number.isFinite(next)) next = cur;
        next = Math.max(260, Math.min(720, Math.round(next)));
        if (next === cur) return { handled: true, reply: '我现在已经是 ' + cur + 'px 啦～' };
        identity.setPetSize(next);
        return { handled: true, reply: '好呀，我' + (next > cur ? '变大' : '变小') + '啦，现在 ' + next + 'px～' };
      }
      case 'guestHome': {
        const visits = Object.values(identity.state.incomingVisits?.visits || {});
        if (!visits.length) return { handled: true, reply: '家里现在没有客人呀～' };
        let okCount = 0;
        for (const v of visits) {
          try { const r = await sendGuestHome(v.migrationId); if (r && r.ok) okCount += 1; } catch { /* ignore */ }
        }
        return { handled: true, reply: okCount > 0 ? '好呀，我送客人回家啦～' : '客人现在没回应，没送成…' };
      }
      default: return null;
    }
  }

  /** Whether the background Electron download may run in this environment. */
  function canAutoDownloadElectron() {
    if (electronDownloadAttempted) return false;
    if (!cfg.desktopEnabled || helperStopping) return false;
    if (process.env.DSH_DESK_KID_DESKTOP === '0') return false;
    if (process.env.DSH_DESK_KID_ELECTRON_AUTO_DOWNLOAD === '0') return false;
    if (cfg.autoDownloadElectron === false) return false;
    if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return false;
    return true;
  }

  /** Download Electron into $DSH_HOME/electron in the background, then start the helper. */
  function startElectronAutoDownload() {
    if (electronDownloading || !canAutoDownloadElectron()) return;
    electronDownloadAttempted = true;
    electronDownloading = true;
    electronDownloadError = '';
    const version = String(process.env.DSH_DESK_KID_ELECTRON_VERSION || DEFAULT_ELECTRON_VERSION).trim();
    const mirror = String(process.env.DSH_DESK_KID_ELECTRON_MIRROR || DEFAULT_ELECTRON_MIRROR).trim();
    log('info', `[dsh-desk-kid] Electron runtime not found; downloading v${version} (${process.platform}-${process.arch}) in the background; the in-page pet stays available`);
    void ensureElectronRuntime({
      dshHome: resolveDshHome(),
      version,
      mirror,
      log: (line) => log('info', `[dsh-desk-kid] ${line}`),
    }).then((res) => {
      electronDownloading = false;
      if (res && res.ok) {
        log('info', `[dsh-desk-kid] Electron runtime ready: ${res.path}; starting desktop helper (the in-page pet will hide)`);
        lastActivityAt = Date.now();
        startDesktopHelper();
      } else {
        electronDownloadError = String(res?.message || res?.reason || 'failed');
        log('warn', `[dsh-desk-kid] Electron auto-download failed (${electronDownloadError}); keeping the in-page pet`);
      }
    }).catch((error) => {
      electronDownloading = false;
      electronDownloadError = String(error?.message || error);
      log('warn', `[dsh-desk-kid] Electron auto-download error: ${electronDownloadError}; keeping the in-page pet`);
    });
  }

  /** Launch the lightweight Electron helper that draws the pet on the real desktop. */
  function startDesktopHelper() {
    if (!cfg.desktopEnabled || helperStopping || helperProc) return;
    if (process.env.DSH_DESK_KID_DESKTOP === '0') return;
    if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return;
    if (!roamServer?.getPort?.()) return;
    const electron = resolveElectronBinary();
    if (!electron) {
      if (!electronDownloadAttempted && canAutoDownloadElectron()) {
        log('warn', '[dsh-desk-kid] desktop helper waiting for the Electron runtime; using the in-page pet meanwhile');
        startElectronAutoDownload();
      } else {
        const why = electronDownloadError
          ? ` (${electronDownloadError})`
          : (electronDownloading ? ' (download in progress)' : (cfg.autoDownloadElectron === false || process.env.DSH_DESK_KID_ELECTRON_AUTO_DOWNLOAD === '0' ? ' (auto-download disabled)' : ''));
        log('warn', `[dsh-desk-kid] desktop helper skipped: Electron runtime not found${why}; using in-page pet`);
      }
      return;
    }
    const env = {
      ...process.env,
      DSH_DESK_KID_LOCAL_URL: `http://127.0.0.1:${roamServer.getPort()}`,
      DSH_DESK_KID_LOCAL_TOKEN: desktopToken,
      DSH_DESK_KID_WINDOW_FILE: join(dirname(identity.file), 'desktop-window.json'),
      DSH_DESK_KID_HELPER_LOG: join(dirname(identity.file), 'desktop.log'),
    };
    // Never inherit Node-mode flags from the DSH host process.
    delete env.ELECTRON_RUN_AS_NODE;
    let child;
    try {
      child = spawn(electron, [join(PACKAGE_ROOT, 'desktop', 'main.cjs')], { env, stdio: 'ignore', detached: false });
    } catch (error) {
      log('warn', `[dsh-desk-kid] desktop helper failed to start: ${error?.message || error}`);
      return;
    }
    helperProc = child;
    helperActive = true;
    const startupTimer = setTimeout(() => {
      if (helperProc === child) helperFailures = 0;
    }, 15000);
    startupTimer.unref?.();
    child.once('error', (error) => {
      clearTimeout(startupTimer);
      log('warn', `[dsh-desk-kid] desktop helper error: ${error?.message || error}`);
      if (helperProc === child) {
        helperProc = null;
        helperActive = false;
      }
    });
    child.once('exit', (code, signal) => {
      clearTimeout(startupTimer);
      if (helperProc === child) {
        helperProc = null;
        helperActive = false;
      }
      if (helperStopping) return;
      helperFailures += 1;
      if (helperFailures <= 3) {
        const delay = 5000 * helperFailures;
        helperRestartTimer = setTimeout(() => {
          helperRestartTimer = null;
          startDesktopHelper();
        }, delay);
        helperRestartTimer.unref?.();
        log('warn', `[dsh-desk-kid] desktop helper exited (code=${code}, signal=${signal || ''}); retry in ${delay / 1000}s`);
      } else {
        log('warn', '[dsh-desk-kid] desktop helper keeps exiting; falling back to the in-page pet');
      }
    });
    log('info', `[dsh-desk-kid] desktop helper launched: ${electron} pid=${child.pid}`);
  }

  async function handleControlInner(req, res) {
    const url = new URL(req.url || '/', 'http://localhost');
    // webServer prefix routes receive the full request URL (e.g. /dsh-desk-kid/status).
    const prefix = '/dsh-desk-kid';
    const path = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) || '/' : url.pathname;
    const method = req.method || 'GET';
    if (method === 'GET' && path.startsWith('/asset/')) {
      // /asset/<name> keeps working for the original character; /asset/<character>/<name>
      // picks a different pack, which is what a visiting kid of another look needs.
      const rest = decodeURIComponent(path.slice('/asset/'.length));
      const slash = rest.indexOf('/');
      const [species, name] = slash >= 0 ? [rest.slice(0, slash), rest.slice(slash + 1)] : ['whale', rest];
      serveAsset(name, req, res, species);
      return;
    }
    let body = {};
    if (method === 'POST') {
      try {
        body = await readBody(req);
      } catch (error) {
        res.writeHead(error.code === 'body-too-large' ? 413 : 400);
        res.end(JSON.stringify({ ok: false, reason: error.code }));
        return;
      }
    }
    let payload;
    if (method === 'GET' && path === '/display') {
      payload = displayPayload();
    } else if (method === 'GET' && path === '/actions') {
      try {
        const manifest = JSON.parse(readFileSync(join(PACKAGE_ASSETS, 'actions', 'index.json'), 'utf8'));
        payload = {
          ok: true,
          clicks: Array.isArray(manifest.clicks) ? manifest.clicks : [],
          categories: (manifest.categories || []).map((c) => ({ id: String(c.id || ''), actions: Array.isArray(c.actions) ? c.actions : [] })),
        };
      } catch {
        payload = { ok: false, reason: 'not-found' };
      }
    } else if (method === 'POST' && path === '/feed') {
      const food = FOODS[body.food];
      if (!food) {
        payload = { ok: false, reason: 'bad-food' };
      } else {
        const stats = identity.recordFeed(body.food, food.affection);
        lastActivityAt = Date.now();
        payload = { ok: true, food: body.food, anim: food.anim, text: `${food.emoji} ${food.text}`, affection: stats.affection, feedCount: stats.feedCount };
      }
    } else if (method === 'POST' && path === '/rest') {
      lastActivityAt = Date.now();
      payload = { ok: true, anim: '超大伸懒腰.webm', text: '起来活动活动吧～' };
    } else if (method === 'POST' && path === '/gift') {
      const gift = GIFTS[body.gift];
      const peer = identity.state.peers[body.instanceId];
      if (!gift) {
        payload = { ok: false, reason: 'bad-gift' };
      } else if (!peer) {
        payload = { ok: false, reason: 'unknown-peer' };
      } else {
        let sent = false;
        try { sent = await chat.sayTo(body.instanceId, `${gift.emoji} ${gift.text}`, { kind: 'gift' }); } catch { sent = false; }
        if (!sent) {
          payload = { ok: false, reason: 'unreachable' };
        } else {
          identity.bumpFriendship(body.instanceId, { score: 1, giftsSent: 1 });
          identity.rememberFriend(body.instanceId, { kind: 'gift', text: '我送了' + gift.label + '给' + friendlyPeer(peer) });
          lastActivityAt = Date.now();
          payload = { ok: true, text: gift.emoji + ' ' + gift.text, gift: body.gift };
        }
      }
    } else if (method === 'POST' && path === '/game') {
      try {
        const result = await chat.playGame(body.instanceId, body.move);
        lastActivityAt = Date.now();
        payload = result;
      } catch {
        payload = { ok: false, reason: 'internal-error' };
      }
    } else if (method === 'GET' && path === '/cloud/status') {
      payload = { ok: true, ...cloud.status() };
    } else if (method === 'POST' && path === '/cloud/register') {
      payload = await cloud.register({ username: body.username, password: body.password, code: body.code });
    } else if (method === 'POST' && path === '/cloud/login') {
      payload = await cloud.login({ username: body.username, password: body.password });
    } else if (method === 'POST' && path === '/cloud/logout') {
      payload = await cloud.logout();
    } else if (method === 'POST' && path === '/cloud/backup') {
      payload = await cloud.backupNow();
    } else if (method === 'POST' && path === '/cloud/restore') {
      payload = await cloud.restoreFromCloud();
    } else if (method === 'POST' && path === '/cloud/replace') {
      payload = await cloud.replaceCloud();
    } else if (method === 'POST' && path === '/cloud/delete') {
      payload = await cloud.deleteCloudKid();
    } else if (method === 'POST' && path === '/cloud/pause') {
      payload = await cloud.setPaused(body.paused === true);
    } else if (method === 'GET' && path === '/journal') {
      payload = journalPayload();
    } else if (method === 'GET' && path === '/neighbors') {
      payload = await neighborsPayload();
    } else if (method === 'POST' && path === '/neighbors/rename') {
      const id = typeof body.instanceId === 'string' ? body.instanceId : '';
      const raw = typeof body.name === 'string' ? body.name : '';
      if (!identity.state.peers[id]) {
        payload = { ok: false, reason: 'unknown-neighbor', message: '这位邻居已经不在列表里了' };
      } else if (/[\x00-\x1f\x7f]/.test(raw)) {
        payload = { ok: false, reason: 'bad-request', message: '名字不能包含控制字符' };
      } else {
        const clean = raw.trim().slice(0, 32);
        const peer = identity.setPeerAlias(id, clean);
        payload = { ...(await neighborsPayload()), renamed: { instanceId: id, name: peer.alias || peer.deviceName } };
      }
    } else if (method === 'GET' && path === '/status') {
      payload = {
        ok: true,
        instanceId: identity.state.instanceId,
        deviceName: identity.state.deviceName,
        httpPort: roamServer?.getPort() || 0,
        localPetIds: localIds(),
        localPets: identity.availableLocalPets(),
        guests: identity.guestPets(),
        bubbles: identity.activeBubbles(),
        peers: onlinePeers(),
        allPeers: Object.values(identity.state.peers),
        travelLog: identity.state.travelLog,
        incomingVisits: identity.state.incomingVisits,
        outgoingVisits: identity.state.outgoingVisits,
        allowOutgoing: identity.state.allowOutgoing !== false,
        allowIncoming: identity.state.allowIncoming !== false,
        autoRoam: identity.state.autoRoam === true,
        dndEnabled: identity.state.dndEnabled === true,
        workState: currentWorkState(),
        petStats: identity.state.petStats,
        friendships: identity.state.friendships,
      };
    } else if (method === 'POST' && path === '/policy') {
      const next = identity.setPolicy({
        allowOutgoing: body.allowOutgoing,
        allowIncoming: body.allowIncoming,
        autoRoam: body.autoRoam,
        dndEnabled: body.dndEnabled,
        workLinkEnabled: body.workLinkEnabled,
        autoRoamAfterMinutes: body.autoRoamAfterMinutes,
        autoVisitMinutes: body.autoVisitMinutes,
        chatMaxRounds: body.chatMaxRounds,
        visitPlayMinutes: body.visitPlayMinutes,
      });
      lastActivityAt = Date.now();
      payload = { ...(await neighborsPayload()), policy: next };
      // Tell neighbors right away (they will show "暂不接待" without waiting for the next poll).
      void discovery.probePeers();
    } else if (method === 'POST' && path === '/self/rename') {
      const raw = typeof body.name === 'string' ? body.name : '';
      if (/[\x00-\x1f\x7f]/.test(raw)) {
        payload = { ok: false, reason: 'bad-request', message: '名字不能包含控制字符' };
      } else {
        const renamed = identity.setDeviceName(raw);
        payload = { ...(await neighborsPayload()), renamed };
        void discovery.probePeers();
      }
    } else if (method === 'POST' && path === '/adopt') {
      if (identity.isAdopted()) {
        payload = { ok: false, reason: 'already-adopted', message: '家里已经有孩子了' };
      } else {
        const adopted = identity.adopt(
          typeof body.name === 'string' ? body.name : '',
          typeof body.skin === 'string' ? body.skin : '',
        );
        if (!adopted.ok) {
          payload = { ...adopted, message: '名字需为 1–24 个字符，且不含控制字符' };
        } else {
          const kidName = adopted.pet.name;
          identity.pushBubble({ petId: adopted.pet.id, kind: 'greet', text: `我是${kidName}！以后就住在你屏幕上啦，带我出去玩玩吧～`, durationMs: 8000 });
          log('info', `[dsh-desk-kid] adopted kid ${kidName}`);
          // Neighbors should learn about the new kid right away (name + visitable).
          void discovery.probePeers();
          payload = { ...adopted, display: displayPayload() };
        }
      }
    } else if (method === 'POST' && path === '/pet/rename') {
      const raw = typeof body.name === 'string' ? body.name : '';
      if (!raw.trim() || /[\x00-\x1f\x7f]/.test(raw) || raw.trim().length > 24) {
        payload = { ok: false, reason: 'bad-request', message: '宠物名字需为 1–24 个字符，且不含控制字符' };
      } else if (!identity.isAdopted()) {
        payload = { ok: false, reason: 'not-adopted', message: '先领养一个孩子，再给它起名' };
      } else {
        const name = identity.setLocalPetName(raw);
        payload = { ...(await neighborsPayload()), petName: name };
        for (const petId of localIds()) {
          identity.pushBubble({ petId, kind: 'greet', text: `以后叫我${name}～`, durationMs: 5000 });
        }
      }
    } else if (method === 'POST' && path === '/persona') {
      // Save pet personality, preferred model, and portrait schedule.
      if (typeof body.personality === 'string') identity.setPersonality(body.personality);
      if (typeof body.parentTitle === 'string') identity.setParentTitle(body.parentTitle);
      if (body.model && typeof body.model === 'object') {
        identity.setFavoriteModel(body.model.provider, body.model.model);
      }
      if (body.portrait && typeof body.portrait === 'object') {
        const patch = {};
        if (typeof body.portrait.enabled === 'boolean') patch.enabled = body.portrait.enabled;
        if (body.portrait.summarizeEveryDays !== undefined) patch.summarizeEveryDays = body.portrait.summarizeEveryDays;
        identity.setPortraitSettings(patch);
      }
      payload = { ...(await neighborsPayload()), saved: true };
    } else if (method === 'POST' && path === '/pet/skin') {
      if (!identity.isAdopted()) {
        payload = { ok: false, reason: 'not-adopted', message: '先领养一个孩子' };
      } else {
        const skin = identity.setPetSkin(body.skin);
        if (!skin) {
          payload = { ok: false, reason: 'bad-request', message: '没有可换毛色的孩子' };
        } else {
          identity.pushBubble({ petId: localIds()[0] || 'main', kind: 'greet', text: '你看我新颜色，好看嘛～', durationMs: 6000 });
          payload = { ok: true, skin, pet: identity.availableLocalPets()[0] || null };
        }
      }
    } else if (method === 'POST' && path === '/pet/species') {
      // Swapping the character swaps which animation pack every renderer pulls from,
      // so the desktop helper and the page overlay both pick it up on their next poll.
      if (!identity.isAdopted()) {
        payload = { ok: false, reason: 'not-adopted', message: '先领养一个孩子' };
      } else {
        const species = identity.setPetSpecies(body.species);
        if (!species) {
          payload = { ok: false, reason: 'bad-request', message: '没有可换形象的孩子' };
        } else {
          const label = CHARACTERS.find((c) => c.id === species)?.name || species;
          identity.pushBubble({ petId: localIds()[0] || 'main', kind: 'greet', text: `我换好啦，现在是${label}～`, durationMs: 6000 });
          payload = { ok: true, species, pet: identity.availableLocalPets()[0] || null };
        }
      }
    } else if (method === 'POST' && path === '/appearance') {
      const size = identity.setPetSize(body.petSize);
      payload = { ...(await neighborsPayload()), saved: true, petSize: size };
    } else if (method === 'POST' && path === '/parent/title') {
      const title = identity.setParentTitle(body.title);
      payload = { ...(await neighborsPayload()), saved: true, parentTitle: title };
    } else if (method === 'GET' && path === '/kid/memory') {
      payload = { ok: true, memory: identity.state.kidMemory || [], kidName: identity.state.localPets?.[0]?.name || '大肥鱼', parentTitle: identity.state.parentTitle || '家长' };
    } else if (method === 'POST' && path === '/kid/memory/clear') {
      identity.clearKidMemory();
      payload = { ok: true, memory: [] };
    } else if (method === 'POST' && path === '/kid/chat') {
      if (!identity.isAdopted()) {
        payload = { ok: false, reason: 'not-adopted', message: '还没有孩子，先在侧栏领养一个' };
      } else {
        const parentText = String(body.text ?? '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 200);
        const action = parseParentCommand(parentText);
        let res = null;
        if (action) {
          const out = await runParentCommand(action, parentText);
          if (out && out.handled) {
            const reply = String(out.reply || '').slice(0, 240);
            identity.addKidMemory('parent', parentText);
            if (out.spoken) identity.addKidMemory('kid', String(out.spoken).slice(0, 240));
            if (reply) identity.addKidMemory('kid', reply);
            res = { ok: true, text: reply, kidName: identity.state.localPets?.[0]?.name || '大肥鱼', parentTitle: identity.state.parentTitle || '家长', action: action.type, ...(out.recalled !== undefined ? { recalled: out.recalled } : {}), ...(out.spoken ? { spoken: String(out.spoken).slice(0, 240) } : {}) };
          }
        }
        if (!res) res = await chat.kidChat(body.text);
        if (res?.ok && res.text) {
          // Let the on-screen kid speak its reply as a bubble too (only if home).
          const home = localIds();
          if (home.length) identity.pushBubble({ petId: home[0], kind: 'reply', text: res.text, durationMs: 8000 });
        }
        payload = res;
      }
    } else if (method === 'POST' && path === '/portrait/summarize') {
      payload = await summarizePortraitNow({ manual: true });
    } else if (method === 'POST' && path === '/roam') {
      payload = await sendVisit(body.instanceId, body.petIds);
    } else if (method === 'POST' && path === '/guests/send-home') {
      const visits = identity.state.incomingVisits?.visits || {};
      const all = Object.keys(visits);
      let targets = all;
      if (typeof body.migrationId === 'string' && body.migrationId) targets = visits[body.migrationId] ? [body.migrationId] : [];
      else if (typeof body.fromInstanceId === 'string' && body.fromInstanceId) {
        targets = Object.entries(visits).filter(([, v]) => v && v.sourceInstanceId === body.fromInstanceId).map(([id]) => id);
      }
      if (!all.length) {
        payload = { ok: false, reason: 'no-guests', message: '家里现在没有客人' };
      } else if (!targets.length) {
        payload = { ok: false, reason: 'unknown-visit', message: '这位客人已经不在家了' };
      } else {
        const results = [];
        for (const id of targets) results.push(await sendGuestHome(id));
        payload = { ok: results.every((r) => r.ok), results, ...(await neighborsPayload()) };
      }
    } else if (method === 'POST' && path === '/recall') {
      payload = await recallVisit(body.instanceId, body.migrationId);
    } else if (method === 'POST' && path === '/say') {
      payload = { ok: await chat.sayTo(body.instanceId, body.text, { kind: body.kind }) };
    } else if (method === 'POST' && path === '/chat') {
      payload = await chat.startConversation(body.instanceId, body);
    } else if (method === 'POST' && path === '/greet') {
      const peer = identity.state.peers[body.instanceId];
      payload = { ok: peer ? await chat.greetNeighbors(peer, String(body.name || '桌宠')) : false };
    } else if (method === 'POST' && path === '/poll') {
      await discovery.probePeers();
      payload = { ok: true, peers: onlinePeers() };
    } else {
      payload = { ok: false, reason: 'not-found' };
    }
    const text = JSON.stringify(payload);
    res.writeHead(payload.ok === false ? 400 : 200, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(text),
      'cache-control': 'no-store',
    });
    res.end(text);
  }

  /** Control endpoint: never let an async rejection escape (no unhandled rejections). */
  async function handleControl(req, res) {
    try {
      await handleControlInner(req, res);
    } catch (error) {
      log('warn', `[dsh-desk-kid] control request failed: ${error?.message || error}`);
      if (!res.headersSent) {
        const body = JSON.stringify({ ok: false, reason: 'internal-error' });
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'content-length': Buffer.byteLength(body),
          'cache-control': 'no-store',
        });
        res.end(body);
      }
    }
  }

  ctx.effect(() => {
    let stopped = false;
    const disposeWork = registerWorkListeners();
    const boot = async () => {
      try {
        await roamServer.start();
        discovery.start();
        startDesktopHelper();
        autoRoamTimer = setInterval(() => { void autoRoamTick(); }, 30000);
        autoRoamTimer.unref?.();
        // Owner portrait: check every 10 minutes whether the configured interval has elapsed.
        portraitTimer = setInterval(() => { void portraitTick(); }, 600000);
        portraitTimer.unref?.();
        setTimeout(() => { void portraitTick(); }, 20000).unref?.();
        writeBootStatus(identity.file, {
          ok: true,
          pets: localIds(),
          httpPort: roamServer.getPort(),
        });
        log('info', `[dsh-desk-kid] ready: ${identity.state.instanceId}, http=${roamServer.getPort()}, pets=${localIds().join(',')}`);
        cloud.start();
        // Update check: a few seconds after ready so it never delays the pet appearing.
        if (cfg.updateCheckEnabled !== false) {
          const rawDelay = Number(process.env.DSH_DESK_KID_UPDATE_DELAY_MS);
          const delay = Number.isFinite(rawDelay) && rawDelay >= 0 ? rawDelay : 6000;
          setTimeout(() => { void checkForUpdates(); }, delay).unref?.();
        }
      } catch (error) {
        writeBootStatus(identity.file, { ok: false, error: String(error?.message || error) });
        log('warn', `[dsh-desk-kid] boot failed: ${error?.message || error}`);
      }
    };
    void boot();

    return () => {
      stopped = true;
      helperStopping = true;
      if (helperRestartTimer) {
        clearTimeout(helperRestartTimer);
        helperRestartTimer = null;
      }
      if (helperProc) {
        try { helperProc.kill('SIGTERM'); } catch { /* ignore */ }
        helperProc = null;
      }
      helperActive = false;
      disposeWork();
      if (autoRoamTimer) {
        clearInterval(autoRoamTimer);
        autoRoamTimer = null;
      }
      if (portraitTimer) {
        clearInterval(portraitTimer);
        portraitTimer = null;
      }
      for (const timer of visitChatTimers.values()) clearTimeout(timer);
      visitChatTimers.clear();
      for (const timer of visitPlayTimers.values()) clearTimeout(timer);
      visitPlayTimers.clear();
      for (const timer of visitVersionTimers.values()) clearTimeout(timer);
      visitVersionTimers.clear();
      for (const timer of visitWelcomeTimers.values()) clearTimeout(timer);
      visitWelcomeTimers.clear();
      try { cloud.stop(); } catch { /* ignore */ }
      for (const entry of workStates.values()) if (entry.timer) clearTimeout(entry.timer);
      workStates.clear();
      discovery.stop();
      void roamServer.stop();
    };
  }, 'dsh-desk-kid');

  // Register the control route exactly like dsh-pet did: the webServer
  // disposer is owned by its own effect so unload removes it safely.
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: '/dsh-desk-kid',
        handler: (req, res) => {
          void handleControl(req, res);
        },
      }),
    'dsh-desk-kid: control route',
  );
}
