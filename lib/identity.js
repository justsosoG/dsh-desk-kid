/** Persistent identity, local/guest pets, paired peers, travel log and offline message queue. */

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir, hostname, platform, userInfo } from 'node:os';
import { execFileSync } from 'node:child_process';
import { randomUUID, hkdfSync } from 'node:crypto';
import { randomKey, randomPairCode } from './crypto.js';
import { generateKxKeys } from './kx.js';
import { DEFAULT_SKIN, normalizeSkin, skinFilter } from './skins.js';
import { DEFAULT_CHARACTER, normalizeCharacter, characterPack } from './characters.js';

export function resolveDshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh');
}

/** How long a bubble should stay so the text is readable: ~170ms/char + 2.6s, clamped. */
export function bubbleDuration(text) {
  const len = String(text ?? '').trim().length;
  return Math.max(4500, Math.min(15000, Math.round(len * 170 + 2600)));
}

/** Roam plugin data root (own directory; no longer shared with dsh-pet). */
export function roamDataDir(dshHome = resolveDshHome()) {
  return join(dshHome, 'dsh-desk-kid');
}

export function stateFilePath(dshHome = resolveDshHome()) {
  return join(roamDataDir(dshHome), 'state.json');
}

/** Previous companion layout, read once to keep the device id and paired peers. */
export function legacyStateFilePath(dshHome = resolveDshHome()) {
  return join(dshHome, 'dsh-pet', 'roam', 'state.json');
}

/**
 * One-time migration from the previous package id `dsh-pet-roam` to `dsh-desk-kid`:
 * copy the data directory (identity, keys, peers, memory, portrait, window positions)
 * so the renamed plugin keeps the same kid. Best-effort; never throws.
 */
export function migrateLegacyDataDir(dshHome = resolveDshHome()) {
  try {
    const oldDir = join(dshHome, 'dsh-pet-roam');
    const newDir = join(dshHome, 'dsh-desk-kid');
    if (existsSync(join(newDir, 'state.json')) || !existsSync(join(oldDir, 'state.json'))) return false;
    mkdirSync(newDir, { recursive: true });
    copyFileSync(join(oldDir, 'state.json'), join(newDir, 'state.json'));
    for (const extra of ['desktop-window.json', 'boot.json']) {
      if (existsSync(join(oldDir, extra))) copyFileSync(join(oldDir, extra), join(newDir, extra));
    }
    return true;
  } catch {
    return false;
  }
}

export function derivePairKey(code, nonceA, nonceB) {
  const salt = Buffer.from(`${nonceA}:${nonceB}`, 'utf8');
  return Buffer.from(hkdfSync('sha256', Buffer.from(String(code), 'utf8'), salt, Buffer.from('dsh-pet-roam-v1'), 32)).toString('base64url');
}

const BAD_HOSTNAMES = new Set(['', 'bogon', 'localhost', 'localhost.localdomain', 'unknown']);

/**
 * Human-friendly machine name. On macOS `hostname` often resolves to the
 * reverse-DNS placeholder "bogon", so prefer the user-visible ComputerName.
 */
export function systemDeviceName() {
  try {
    if (process.platform === 'darwin') {
      const name = execFileSync('scutil', ['--get', 'ComputerName'], { timeout: 1500 }).toString('utf8').trim();
      if (!BAD_HOSTNAMES.has(name.toLowerCase())) return name.slice(0, 80);
    }
  } catch {
    /* fall through */
  }
  try {
    const raw = String(hostname() || '').replace(/\.local$/i, '').trim();
    if (!BAD_HOSTNAMES.has(raw.toLowerCase())) return raw.slice(0, 80);
  } catch {
    /* fall through */
  }
  try {
    const user = userInfo().username;
    if (user) return `${user} 的电脑`.slice(0, 80);
  } catch {
    /* fall through */
  }
  return '我的电脑';
}

/** The one built-in pet. A visit sends this profile; nothing else is migrated. */
export function defaultLocalPet(skin, species) {
  return {
    id: 'main', name: '大肥鱼', kind: 'whale', color: '#5bb8e6',
    skin: normalizeSkin(skin), species: normalizeCharacter(species),
  };
}

/** Friendship label derived from the accumulated score. */
export function friendshipTitle(score) {
  const n = Number(score) || 0;
  if (n >= 50) return '老铁';
  if (n >= 20) return '常客';
  if (n >= 5) return '熟客';
  return '新朋友';
}

/** Public, sanitized pet fields (safe to show in UI and send to another machine). */
export function publicPet(pet) {
  if (!pet || typeof pet !== 'object') return null;
  const skin = normalizeSkin(pet.skin);
  return {
    id: String(pet.id || ''),
    name: String(pet.name || '桌宠').slice(0, 32),
    kind: ['whale', 'cat', 'blob'].includes(pet.kind) ? pet.kind : 'whale',
    color: /^#[0-9a-fA-F]{6}$/.test(String(pet.color || '')) ? pet.color : '#5bb8e6',
    // The look travels with the pet: hosts and the desktop helper read skinFilter
    // instead of carrying a copy of the table.
    skin,
    // The coat travels with the pet: hosts and the desktop helper read this instead
    // of carrying a copy of the table.
    skinFilter: skinFilter(skin),
    // ...and so does the character: `pack` is the asset directory its clips live in.
    species: normalizeCharacter(pet.species),
    pack: characterPack(pet.species),
  };
}

function emptyState() {
  return {
    instanceId: randomUUID(),
    deviceName: hostname(),
    platform: platform(),
    deviceNameCustom: false,
    sharedKey: randomKey(),
    keyId: '',
    kxPub: '',
    kxPriv: '',
    // Visit consent: may our pet go out, and may other pets come in?
    allowOutgoing: true,
    allowIncoming: true,
    autoRoam: false,
    autoRoamAfterMinutes: 30,
    autoVisitMinutes: 20,
    dndEnabled: false,
    workLinkEnabled: true,
    chatMaxRounds: 6,
    // During a visit, the two kids play a quick game (rock-paper-scissors) every N minutes.
    visitPlayMinutes: 3,
    friendships: {},
    petStats: { affection: 0, feedCount: 0, lastFedAt: 0 },
    // Big pet personality & owner portrait (for pet-to-pet chat).
    personality: '',
    favoriteModel: { provider: '', model: '' },
    petSize: 462,
    // How the kid addresses the user (家长 / 爸爸 / 妈妈 …), and the kid's memory
    // of private parent↔kid chats.
    parentTitle: '家长',
    kidMemory: [],
    portrait: { text: '', updatedAt: 0, summarizedThrough: 0, summarizeEveryDays: 7, enabled: true },
    // Token accounting: overall totals, last call, per-neighbor and portrait summaries.
    tokenStats: {
      calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0,
      last: null,
      portrait: { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, lastAt: 0, lastTotalTokens: 0 },
      parent: { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, lastAt: 0, lastTotalTokens: 0 },
      peers: {},
    },
    pairingCode: '',
    pairingExpiresAt: 0,
    peers: {},
    // A fresh install has no kid on screen: it stays empty until the parent adopts one.
    localPets: [],
    // Stable id of the kid (survives moving to another machine); '' when no kid.
    kidId: '',
    guests: [],
    bubbles: [],
    travelLog: [],
    // Recent visit-chat openings (local only, never part of the cloud projection).
    visitOpenings: [],
    pendingMessages: [],
    outgoingVisits: {},
    incomingVisits: { visits: {} },
    // Reminder to ask the parent to upgrade after visiting a newer household.
    pendingUpgrade: null,
    // Per-friend shared memories (local only, never in the cloud projection).
    friendMemories: {},
    // Live activity of the current outgoing visit (local only; shown to the parent).
    visitActivity: null,
  };
}

export class IdentityStore {
  constructor(file, legacyFile, options = {}) {
    if (file === undefined) {
      migrateLegacyDataDir();
      file = stateFilePath();
      legacyFile = legacyStateFilePath();
    }
    this.file = file;
    this.legacyFile = legacyFile || null;
    this.existed = existsSync(file) || Boolean(legacyFile && existsSync(legacyFile));
    this.state = this.load();
    if (!Array.isArray(this.state.guests)) this.state.guests = [];
    if (!Array.isArray(this.state.bubbles)) this.state.bubbles = [];
    if (!Array.isArray(this.state.visitOpenings)) this.state.visitOpenings = [];
    let dirty = false;
    // Adoption gate: the plugin's own install path (adoptGate) starts a brand-new
    // machine childless until POST /adopt. An upgrade — a state file already existed —
    // keeps the kid it had. `adopted` is deliberately absent from the defaults so its
    // presence in the file distinguishes "never decided" from "decided: no".
    if (typeof this.state.adopted !== 'boolean') {
      this.state.adopted = !(options.adoptGate && !this.existed);
      dirty = true;
    }
    if (this.state.adopted && (!Array.isArray(this.state.localPets) || this.state.localPets.length === 0)) {
      // Older state files predate the built-in pet store: seed the default pet.
      this.state.localPets = [defaultLocalPet()];
      dirty = true;
    }
    if (!this.state.adopted) this.state.localPets = [];
    // Every kid gets a stable id (older installs upgrade here on first load).
    if (this.state.adopted) {
      if (typeof this.state.kidId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(this.state.kidId)) {
        this.state.kidId = randomUUID();
        dirty = true;
      }
      if (!Number.isFinite(Number(this.state.adoptedAt)) || !Number(this.state.adoptedAt)) {
        this.state.adoptedAt = Date.now();
        dirty = true;
      }
    } else {
      this.state.kidId = '';
    }
    if (!this.state.kxPriv || !this.state.kxPub) {
      const keys = generateKxKeys();
      this.state.kxPub = keys.kxPub;
      this.state.kxPriv = keys.kxPriv;
      dirty = true;
    }
    if (typeof this.state.allowOutgoing !== 'boolean') {
      this.state.allowOutgoing = true;
      dirty = true;
    }
    if (typeof this.state.allowIncoming !== 'boolean') {
      this.state.allowIncoming = true;
      dirty = true;
    }
    if (typeof this.state.deviceNameCustom !== 'boolean') {
      this.state.deviceNameCustom = false;
      dirty = true;
    }
    for (const key of ['autoRoam', 'dndEnabled', 'workLinkEnabled']) {
      if (typeof this.state[key] !== 'boolean') {
        this.state[key] = key === 'autoRoam' || key === 'dndEnabled' ? false : true;
        dirty = true;
      }
    }
    if (!Number.isFinite(this.state.autoRoamAfterMinutes)) this.state.autoRoamAfterMinutes = 30;
    if (!Number.isFinite(this.state.autoVisitMinutes)) this.state.autoVisitMinutes = 20;
    if (!this.state.friendships || typeof this.state.friendships !== 'object' || Array.isArray(this.state.friendships)) {
      this.state.friendships = {};
    }
    if (!this.state.petStats || typeof this.state.petStats !== 'object' || Array.isArray(this.state.petStats)) {
      this.state.petStats = { affection: 0, feedCount: 0, lastFedAt: 0 };
    }
    if (!Number.isFinite(this.state.petStats.affection)) this.state.petStats.affection = 0;
    if (!Number.isFinite(this.state.petStats.feedCount)) this.state.petStats.feedCount = 0;
    if (!Number.isFinite(this.state.petStats.lastFedAt)) this.state.petStats.lastFedAt = 0;
    if (!this.state.personality || typeof this.state.personality !== 'string') this.state.personality = '';
    if (!this.state.favoriteModel || typeof this.state.favoriteModel !== 'object') {
      this.state.favoriteModel = { provider: '', model: '' };
    }
    if (!Number.isFinite(Number(this.state.petSize))) this.state.petSize = 462;
    this.state.petSize = Math.min(720, Math.max(260, Math.round(Number(this.state.petSize))));
    if (typeof this.state.parentTitle !== 'string' || !this.state.parentTitle.trim()) this.state.parentTitle = '家长';
    this.state.parentTitle = this.state.parentTitle.trim().slice(0, 8);
    if (!Array.isArray(this.state.kidMemory)) this.state.kidMemory = [];
    else this.state.kidMemory = this.state.kidMemory
      .filter((m) => m && (m.role === 'parent' || m.role === 'kid') && typeof m.text === 'string' && m.text)
      .map((m) => ({ role: m.role, text: String(m.text).slice(0, 400), at: Number(m.at) || 0 }))
      .slice(-80);
    if (!Number.isFinite(Number(this.state.chatMaxRounds))) this.state.chatMaxRounds = 6;
    this.state.chatMaxRounds = Math.min(20, Math.max(1, Math.round(Number(this.state.chatMaxRounds))));
    if (!Number.isFinite(Number(this.state.visitPlayMinutes))) this.state.visitPlayMinutes = 3;
    this.state.visitPlayMinutes = Math.min(60, Math.max(1, Math.round(Number(this.state.visitPlayMinutes))));
    if (!this.state.portrait || typeof this.state.portrait !== 'object') {
      this.state.portrait = { text: '', updatedAt: 0, summarizedThrough: 0, summarizeEveryDays: 7, enabled: true };
    }
    const portrait = this.state.portrait;
    if (!Number.isFinite(Number(portrait.summarizeEveryDays)) || Number(portrait.summarizeEveryDays) <= 0) portrait.summarizeEveryDays = 7;
    if (typeof portrait.enabled !== 'boolean') portrait.enabled = true;
    if (typeof portrait.text !== 'string') portrait.text = '';
    if (!Number.isFinite(portrait.updatedAt)) portrait.updatedAt = 0;
    if (!Number.isFinite(portrait.summarizedThrough)) portrait.summarizedThrough = 0;
    if (!this.state.tokenStats || typeof this.state.tokenStats !== 'object' || Array.isArray(this.state.tokenStats)) {
      this.state.tokenStats = { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, last: null, portrait: {}, peers: {} };
    }
    {
      const ts = this.state.tokenStats;
      for (const k of ['calls', 'inputTokens', 'outputTokens', 'totalTokens']) {
        if (!Number.isFinite(Number(ts[k]))) ts[k] = 0;
      }
      if (!ts.portrait || typeof ts.portrait !== 'object' || Array.isArray(ts.portrait)) ts.portrait = {};
      for (const k of ['calls', 'inputTokens', 'outputTokens', 'totalTokens', 'lastAt', 'lastTotalTokens']) {
        if (!Number.isFinite(Number(ts.portrait[k]))) ts.portrait[k] = 0;
      }
      if (!ts.parent || typeof ts.parent !== 'object' || Array.isArray(ts.parent)) ts.parent = {};
      for (const k of ['calls', 'inputTokens', 'outputTokens', 'totalTokens', 'lastAt', 'lastTotalTokens']) {
        if (!Number.isFinite(Number(ts.parent[k]))) ts.parent[k] = 0;
      }
      if (!ts.peers || typeof ts.peers !== 'object' || Array.isArray(ts.peers)) ts.peers = {};
      if (ts.last !== null && (typeof ts.last !== 'object' || Array.isArray(ts.last))) ts.last = null;
    }
    // Guest state: older versions had a single `incomingVisits` object; normalize to a multi-visit map.
    const iv = this.state.incomingVisits;
    if (iv && iv.active && !iv.visits) {
      const key = iv.migrationId || 'legacy';
      this.state.incomingVisits = {
        visits: {
          [key]: {
            migrationId: key,
            sourceInstanceId: iv.sourceInstanceId || '',
            sourceName: iv.sourceName || '邻居',
            guestIds: Array.isArray(iv.guestIds) ? iv.guestIds : [],
            petIds: Array.isArray(iv.petIds) ? iv.petIds : [],
            startedAt: iv.startedAt || Date.now(),
          },
        },
      };
    } else if (!iv || typeof iv !== 'object' || !iv.visits || typeof iv.visits !== 'object') {
      this.state.incomingVisits = { visits: {} };
    }
    this.refreshIncomingVisits();
    const overrideName = String(process.env.DSH_DESK_KID_DEVICE_NAME || '').trim();
    if (overrideName) {
      if (this.state.deviceName !== overrideName.slice(0, 80)) {
        this.state.deviceName = overrideName.slice(0, 80);
        dirty = true;
      }
    } else if (!this.state.deviceNameCustom) {
      const current = String(this.state.deviceName || '').trim();
      if (BAD_HOSTNAMES.has(current.toLowerCase())) {
        this.state.deviceName = systemDeviceName();
        dirty = true;
      }
    }
    this.state.keyId = this.keyIdOf(this.state.sharedKey);
    this.seenNonces = new Set();
    // Persist normalized identity (keys, policies, migrated state) on every boot.
    try {
      this.save();
    } catch {
      /* read-only home: keep going with in-memory identity */
    }
  }

  keyIdOf(key) {
    return Buffer.from(key).subarray(0, 8).toString('hex');
  }

  load() {
    try {
      const source = existsSync(this.file)
        ? this.file
        : this.legacyFile && existsSync(this.legacyFile)
          ? this.legacyFile
          : null;
      if (!source) return emptyState();
      const parsed = JSON.parse(readFileSync(source, 'utf8'));
      if (!parsed || typeof parsed !== 'object') return emptyState();
      return { ...emptyState(), ...parsed };
    } catch {
      return emptyState();
    }
  }

  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    renameSync(tmp, this.file);
    try { if (typeof this.onSave === 'function') this.onSave(); } catch { /* listener must not break saving */ }
  }

  /**
   * The kid has moved to another machine: clear everything that belongs to the kid while
   * keeping this device's own identity (keys, neighbours, preferences, cloud login).
   */
  clearKidForMove() {
    this.state.localPets = [];
    this.state.adopted = false;
    this.state.kidId = '';
    this.state.adoptedAt = 0;
    this.state.kidMemory = [];
    this.state.portrait = { text: '', updatedAt: 0, summarizedThrough: 0, summarizeEveryDays: 7, enabled: true };
    this.state.petStats = { affection: 0, feedCount: 0, lastFedAt: 0 };
    this.state.friendships = {};
    this.state.travelLog = [];
    this.state.visitOpenings = [];
    this.state.personality = '';
    this.state.parentTitle = '家长';
    this.state.tokenStats = {
      calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, last: null,
      portrait: { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, lastAt: 0, lastTotalTokens: 0 },
      parent: { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, lastAt: 0, lastTotalTokens: 0 },
      peers: {},
    };
    this.state.bubbles = [];
    this.state.guests = [];
    this.state.incomingVisits = { visits: {} };
    this.state.outgoingVisits = {};
    this.state.pendingMessages = [];
    this.state.pendingUpgrade = null;
    this.state.friendMemories = {};
    this.state.visitActivity = null;
    this.save();
  }

  startPairing(now = Date.now(), ttlMs = 600000) {
    this.state.pairingCode = randomPairCode();
    this.state.pairingExpiresAt = now + ttlMs;
    this.save();
    return this.state.pairingCode;
  }

  checkPairingCode(code, now = Date.now()) {
    return Boolean(
      this.state.pairingCode &&
      now < this.state.pairingExpiresAt &&
      String(code).trim() === this.state.pairingCode,
    );
  }

  consumePairingCode() {
    this.state.pairingCode = '';
    this.state.pairingExpiresAt = 0;
    this.save();
  }

  upsertPeer(peer, key, now = Date.now(), options = {}) {
    if (!peer || typeof peer.instanceId !== 'string' || !peer.instanceId) return null;
    if (peer.instanceId === this.state.instanceId) return null;
    const prev = this.state.peers[peer.instanceId] || {};
    const addresses = Array.from(new Set([
      ...(Array.isArray(prev.addresses) ? prev.addresses : []),
      ...(Array.isArray(peer.addresses) ? peer.addresses : []),
    ])).filter((a) => typeof a === 'string' && /^\d+\.\d+\.\d+\.\d+:\d+$|^[a-z0-9.-]+:\d+$/i.test(a));
    const next = {
      instanceId: peer.instanceId,
      deviceName: String(peer.deviceName || prev.deviceName || peer.instanceId).slice(0, 80),
      // User-assigned nickname survives heartbeats and re-pairing; default is the machine name.
      alias: typeof prev.alias === 'string' ? prev.alias : '',
      platform: String(peer.platform || prev.platform || ''),
      addresses,
      key,
      keyId: this.keyIdOf(key),
      firstSeen: prev.firstSeen || now,
      lastSeen: now,
      away: Boolean(peer.away),
      pets: Array.isArray(peer.pets) ? peer.pets : prev.pets || [],
      kxPub: typeof options.kxPub === 'string' && options.kxPub
        ? options.kxPub
        : typeof peer.kxPub === 'string' && peer.kxPub ? peer.kxPub : prev.kxPub || '',
      allowIncoming: typeof options.allowIncoming === 'boolean'
        ? options.allowIncoming
        : typeof prev.allowIncoming === 'boolean' ? prev.allowIncoming : true,
      allowOutgoing: typeof options.allowOutgoing === 'boolean'
        ? options.allowOutgoing
        : typeof prev.allowOutgoing === 'boolean' ? prev.allowOutgoing : true,
      dndEnabled: typeof options.dndEnabled === 'boolean'
        ? options.dndEnabled
        : typeof prev.dndEnabled === 'boolean' ? prev.dndEnabled : false,
      chatMaxRounds: Number.isFinite(Number(options.chatMaxRounds)) && Number(options.chatMaxRounds) > 0
        ? Math.min(20, Math.max(1, Math.round(Number(options.chatMaxRounds))))
        : (Number.isFinite(Number(prev.chatMaxRounds)) ? Number(prev.chatMaxRounds) : 0),
      // Neighbor's own kid name (advertised); used when announcing where we're going.
      kidName: String(options.kidName ?? peer.kidName ?? prev.kidName ?? '').slice(0, 24),
      // Whether that household has adopted a kid at all; unknown (old versions) = yes.
      hasKid: typeof options.hasKid === 'boolean' ? options.hasKid : (typeof prev.hasKid === 'boolean' ? prev.hasKid : true),
      // App version that household advertised ('' for very old builds); kids compare it when visiting.
      version: String(options.version ?? peer.version ?? prev.version ?? '').slice(0, 24),
      discoveredAt: prev.discoveredAt || now,
      lastSeen: options.discoveredOnly ? (typeof prev.lastSeen === 'number' ? prev.lastSeen : 0) : now,
    };
    this.state.peers[peer.instanceId] = next;
    this.save();
    return next;
  }

  touchPeer(instanceId, patch = {}, now = Date.now()) {
    const peer = this.state.peers[instanceId];
    if (!peer) return null;
    Object.assign(peer, patch, { lastSeen: now });
    this.save();
    return peer;
  }

  removePeer(instanceId) {
    delete this.state.peers[instanceId];
    this.save();
  }

  /** Set (or clear, with '') the user-facing nickname for a paired neighbor. */
  setPeerAlias(instanceId, alias) {
    const peer = this.state.peers[instanceId];
    if (!peer) return null;
    const clean = String(alias ?? '').trim().slice(0, 32);
    peer.alias = clean;
    this.save();
    return peer;
  }

  /** Update visit / focus / auto-roam policies. */
  setPolicy(patch) {
    if (typeof patch?.allowOutgoing === 'boolean') this.state.allowOutgoing = patch.allowOutgoing;
    if (typeof patch?.allowIncoming === 'boolean') this.state.allowIncoming = patch.allowIncoming;
    if (typeof patch?.autoRoam === 'boolean') this.state.autoRoam = patch.autoRoam;
    if (typeof patch?.dndEnabled === 'boolean') this.state.dndEnabled = patch.dndEnabled;
    if (typeof patch?.workLinkEnabled === 'boolean') this.state.workLinkEnabled = patch.workLinkEnabled;
    if (Number.isFinite(Number(patch?.chatMaxRounds))) this.state.chatMaxRounds = Math.min(20, Math.max(1, Math.round(Number(patch.chatMaxRounds))));
    if (patch?.visitPlayMinutes !== undefined && Number.isFinite(Number(patch.visitPlayMinutes))) {
      this.state.visitPlayMinutes = Math.min(60, Math.max(1, Math.round(Number(patch.visitPlayMinutes))));
    }
    if (patch?.autoRoamAfterMinutes !== undefined && Number.isFinite(Number(patch.autoRoamAfterMinutes))) {
      this.state.autoRoamAfterMinutes = Math.min(1440, Math.max(1, Math.round(Number(patch.autoRoamAfterMinutes))));
    }
    if (patch?.autoVisitMinutes !== undefined && Number.isFinite(Number(patch.autoVisitMinutes))) {
      this.state.autoVisitMinutes = Math.min(1440, Math.max(1, Math.round(Number(patch.autoVisitMinutes))));
    }
    this.save();
    return {
      allowOutgoing: this.state.allowOutgoing,
      allowIncoming: this.state.allowIncoming,
      autoRoam: this.state.autoRoam,
      autoRoamAfterMinutes: this.state.autoRoamAfterMinutes,
      autoVisitMinutes: this.state.autoVisitMinutes,
      dndEnabled: this.state.dndEnabled,
      workLinkEnabled: this.state.workLinkEnabled,
      chatMaxRounds: this.state.chatMaxRounds,
      visitPlayMinutes: this.state.visitPlayMinutes,
    };
  }

  /** Recompute the flattened derived fields of the multi-visit guest map. */
  refreshIncomingVisits() {
    const visits = this.state.incomingVisits?.visits || {};
    const list = Object.values(visits);
    const guestIds = list.flatMap((v) => v.guestIds || []);
    const petIds = list.flatMap((v) => v.petIds || []);
    this.state.incomingVisits = list.length
      ? {
          active: true,
          visits,
          guestIds,
          petIds,
          count: list.length,
          sourceName: list.map((v) => v.sourceName).filter(Boolean).join('、'),
        }
      : { visits };
    return this.state.incomingVisits;
  }

  incomingVisitList() {
    return Object.values(this.state.incomingVisits?.visits || {});
  }

  /** Per-neighbor friendship ledger (score, visits, gifts). */
  bumpFriendship(peerId, patch = {}) {
    if (!peerId || typeof peerId !== 'string') return null;
    const now = Date.now();
    const prev = this.state.friendships[peerId] || {};
    const next = {
      score: Math.max(0, (Number(prev.score) || 0) + (Number(patch.score) || 0)),
      visits: Math.max(0, (Number(prev.visits) || 0) + (Number(patch.visits) || 0)),
      giftsSent: Math.max(0, (Number(prev.giftsSent) || 0) + (Number(patch.giftsSent) || 0)),
      giftsReceived: Math.max(0, (Number(prev.giftsReceived) || 0) + (Number(patch.giftsReceived) || 0)),
      games: Math.max(0, (Number(prev.games) || 0) + (Number(patch.games) || 0)),
      firstMetAt: prev.firstMetAt || now,
      lastVisitAt: patch.visits ? now : prev.lastVisitAt || 0,
      lastGiftAt: patch.giftsSent || patch.giftsReceived ? now : prev.lastGiftAt || 0,
    };
    this.state.friendships[peerId] = next;
    this.save();
    return next;
  }

  /** Feed the local pet: bumps owner affection and remembers the last food. */
  recordFeed(foodKey, affection = 1) {
    this.state.petStats.affection = Math.max(0, (Number(this.state.petStats.affection) || 0) + Math.max(0, Number(affection) || 0));
    this.state.petStats.feedCount = (Number(this.state.petStats.feedCount) || 0) + 1;
    this.state.petStats.lastFedAt = Date.now();
    this.state.petStats.lastFood = foodKey;
    this.save();
    return this.state.petStats;
  }

  /** Rename this machine; blank resets to the system computer name. */
  setDeviceName(name) {
    const clean = String(name ?? '').trim().slice(0, 32);
    if (clean) {
      this.state.deviceName = clean;
      this.state.deviceNameCustom = true;
    } else {
      this.state.deviceName = systemDeviceName();
      this.state.deviceNameCustom = false;
    }
    this.save();
    return { deviceName: this.state.deviceName, custom: this.state.deviceNameCustom };
  }

  /** Adoption gate: until this is true the household has no kid on screen at all. */
  isAdopted() {
    return this.state.adopted === true;
  }

  /**
   * Adopt the household kid: it appears on the desktop, starts wandering, and becomes
   * visible to neighbors (their farewell can then name it). An empty name keeps the
   * default; a name longer than 24 chars or with control characters is rejected.
   */
  adopt(name, skin) {
    const raw = String(name ?? '').trim();
    if (raw.length > 24 || /[\x00-\x1f\x7f]/.test(raw)) return { ok: false, reason: 'bad-name' };
    this.state.adopted = true;
    if (!Array.isArray(this.state.localPets) || !this.state.localPets.length) {
      this.state.localPets = [defaultLocalPet(skin)];
    }
    if (raw) this.state.localPets[0].name = raw;
    this.state.localPets[0].skin = normalizeSkin(skin ?? this.state.localPets[0].skin);
    this.state.adoptedAt = Date.now();
    if (typeof this.state.kidId !== 'string' || !this.state.kidId) this.state.kidId = randomUUID();
    this.save();
    const pet = publicPet(this.state.localPets[0]);
    return { ok: true, pet, kidName: pet.name, skin: pet.skin, kidId: this.state.kidId };
  }

  /** Rename the local pet shown in the overlay (independent of the machine name). */
  setLocalPetName(name) {
    const raw = String(name ?? '').trim();
    if (!raw || raw.length > 24 || /[\x00-\x1f\x7f]/.test(raw)) return null;
    const clean = raw;
    if (!Array.isArray(this.state.localPets) || !this.state.localPets[0]) {
      if (!this.isAdopted()) return null; // no kid to rename before adopting
      this.state.localPets = [defaultLocalPet()];
    }
    this.state.localPets[0].name = clean;
    this.save();
    return this.state.localPets[0].name;
  }

  /** Change the kid's look (see lib/skins.js). Null before adoption. */
  setPetSkin(skin) {
    const id = normalizeSkin(skin);
    if (!this.isAdopted() || !Array.isArray(this.state.localPets) || !this.state.localPets[0]) return null;
    this.state.localPets[0].skin = id;
    this.save();
    return id;
  }

  /** The local kid's current look id ('' before adoption). */
  petSkin() {
    return this.isAdopted() ? normalizeSkin(this.state.localPets?.[0]?.skin) : '';
  }

  /** Change which animation pack the local kid is rendered from (see lib/characters.js). */
  setPetSpecies(species) {
    const id = normalizeCharacter(species);
    if (!this.isAdopted() || !Array.isArray(this.state.localPets) || !this.state.localPets[0]) return null;
    this.state.localPets[0].species = id;
    this.save();
    return id;
  }

  /** The local kid's character id ('' before adoption). */
  petSpecies() {
    return this.isAdopted() ? normalizeCharacter(this.state.localPets?.[0]?.species) : '';
  }

  /** Big pet persona (system prompt fragment used in pet-to-pet conversations). */
  setPersonality(text) {
    const clean = String(text ?? '').replace(/\r\n/g, '\n').trim().slice(0, 2000);
    this.state.personality = clean;
    this.save();
    return clean;
  }

  /** Preferred LLM route for the pet's own chat; empty strings mean "follow current conversation model". */
  setFavoriteModel(provider, model) {
    const p = String(provider ?? '').trim().slice(0, 120);
    const m = String(model ?? '').trim().slice(0, 200);
    this.state.favoriteModel = p && m ? { provider: p, model: m } : { provider: '', model: '' };
    this.save();
    return this.state.favoriteModel;
  }

  /** On-screen size (px width) of the pet's animation; 462 is the original dsh-pet width. */
  setPetSize(px) {
    const n = Math.round(Number(px));
    if (!Number.isFinite(n)) return this.state.petSize;
    this.state.petSize = Math.min(720, Math.max(260, n));
    this.save();
    return this.state.petSize;
  }

  /** Configure how often the pet summarizes its owner portrait from real DSH user messages. */
  setPortraitSettings(patch) {
    const portrait = this.state.portrait;
    if (typeof patch?.enabled === 'boolean') portrait.enabled = patch.enabled;
    if (Number.isFinite(Number(patch?.summarizeEveryDays))) {
      portrait.summarizeEveryDays = Math.min(90, Math.max(1, Math.round(Number(patch.summarizeEveryDays))));
    }
    if (typeof patch?.text === 'string') portrait.text = patch.text.trim().slice(0, 1500);
    this.save();
    return portrait;
  }

  /** Store a fresh owner portrait; `summarizedThrough` is the newest message timestamp it covers. */
  setPortraitResult(text, summarizedThrough) {
    const portrait = this.state.portrait;
    portrait.text = String(text ?? '').trim().slice(0, 1500);
    portrait.updatedAt = Date.now();
    if (Number.isFinite(summarizedThrough)) portrait.summarizedThrough = Math.max(Number(portrait.summarizedThrough) || 0, summarizedThrough);
    this.save();
    return portrait;
  }

  /** What the kid calls the user: 家长 / 爸爸 / 妈妈 … (empty resets to 家长). */
  setParentTitle(title) {
    const clean = String(title ?? '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 8);
    this.state.parentTitle = clean || '家长';
    this.save();
    return this.state.parentTitle;
  }

  /** Append one turn to the kid's private memory of parent↔kid chats. */
  addKidMemory(role, text) {
    const clean = String(text ?? '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 400);
    if (!clean) return this.state.kidMemory;
    if (!Array.isArray(this.state.kidMemory)) this.state.kidMemory = [];
    this.state.kidMemory.push({ role: role === 'kid' ? 'kid' : 'parent', text: clean, at: Date.now() });
    this.state.kidMemory = this.state.kidMemory.slice(-80);
    this.save();
    return this.state.kidMemory;
  }

  clearKidMemory() {
    this.state.kidMemory = [];
    this.save();
    return this.state.kidMemory;
  }

  /** Recent kid memory as a short transcript for prompt injection. */
  kidMemoryDigest(limit = 20) {
    const who = (m) => (m.role === 'kid' ? (this.state.localPets?.[0]?.name || '我') : this.state.parentTitle);
    return (this.state.kidMemory || []).slice(-limit).map((m) => `${who(m)}：${m.text}`).join('\n');
  }

  /**
   * Record one LLM call's token usage.
   * `kind: 'portrait'` goes to the portrait bucket; everything else is
   * attributed to the neighbor being chatted with.
   */
  recordTokenUsage(usage, { peerInstanceId = '', peerName = '', kind = 'chat' } = {}) {
    const input = Math.max(0, Math.round(Number(usage?.inputTokens) || 0));
    const output = Math.max(0, Math.round(Number(usage?.outputTokens) || 0));
    const total = Math.max(0, Math.round(Number(usage?.totalTokens) || (input + output)));
    if (!input && !output && !total) return null;
    const ts = this.state.tokenStats;
    const now = Date.now();
    ts.calls += 1;
    ts.inputTokens += input;
    ts.outputTokens += output;
    ts.totalTokens += total;
    ts.last = { at: now, inputTokens: input, outputTokens: output, totalTokens: total, peerInstanceId, peerName, kind };
    if (kind === 'portrait') {
      const p = ts.portrait;
      p.calls += 1;
      p.inputTokens += input;
      p.outputTokens += output;
      p.totalTokens += total;
      p.lastAt = now;
      p.lastTotalTokens = total;
    } else if (kind === 'parent') {
      const p = ts.parent;
      p.calls += 1;
      p.inputTokens += input;
      p.outputTokens += output;
      p.totalTokens += total;
      p.lastAt = now;
      p.lastTotalTokens = total;
    } else {
      const key = peerInstanceId || 'unknown';
      const entry = ts.peers[key] || { deviceName: '', calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, lastAt: 0, lastTotalTokens: 0 };
      entry.deviceName = peerName || entry.deviceName || '邻居';
      entry.calls += 1;
      entry.inputTokens += input;
      entry.outputTokens += output;
      entry.totalTokens += total;
      entry.lastAt = now;
      entry.lastTotalTokens = total;
      ts.peers[key] = entry;
    }
    this.save();
    return ts.last;
  }

  peerKey(instanceId) {
    const peer = this.state.peers[instanceId];
    if (!peer) return null;
    return peer.key || this.state.sharedKey;
  }

  /** Pet ids currently out on a visit (hidden on this machine until recalled). */
  awayPetIds() {
    const away = new Set();
    for (const visit of Object.values(this.state.outgoingVisits || {})) {
      for (const id of visit?.petIds || []) away.add(id);
    }
    return away;
  }

  /** Local pets that are physically here right now (not visiting another machine). */
  availableLocalPets() {
    const away = this.awayPetIds();
    return (this.state.localPets || []).filter((p) => !away.has(p.id)).map(publicPet).filter(Boolean);
  }

  /** Guests currently staying on this machine. */
  guestPets() {
    return (this.state.guests || []).map((g) => ({ ...publicPet(g), fromInstanceId: g.fromInstanceId, fromName: g.fromName })).filter((g) => g.id);
  }

  removeGuests(ids) {
    const set = new Set(ids || []);
    this.state.guests = (this.state.guests || []).filter((g) => !set.has(g.id));
    this.state.bubbles = (this.state.bubbles || []).filter((b) => !set.has(b.petId));
  }

  /** Add a short-lived speech bubble shown by the overlay. */
  pushBubble({ petId, text, kind = 'note', durationMs = 8000 }) {
    const now = Date.now();
    const clean = String(text ?? '').replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ').trim().slice(0, 200);
    if (!clean) return null;
    const kept = (this.state.bubbles || []).filter((b) => b.expiresAt > now);
    // Never shorter than what it takes to read the line: length-aware, and at least
    // the caller's requested duration.
    const ms = Math.max(Number(durationMs) || 0, bubbleDuration(clean));
    const bubble = {
      id: randomUUID(),
      petId: String(petId || 'main'),
      text: clean,
      kind: String(kind || 'note').slice(0, 16),
      createdAt: now,
      expiresAt: now + Math.max(1000, Math.min(60000, ms)),
    };
    kept.push(bubble);
    this.state.bubbles = kept.slice(-12);
    this.save();
    return bubble;
  }

  activeBubbles(now = Date.now()) {
    const active = (this.state.bubbles || []).filter((b) => b.expiresAt > now);
    if (active.length !== (this.state.bubbles || []).length) this.state.bubbles = active;
    return active;
  }

  addPostcard(card) {
    this.state.travelLog.unshift({ ...card, at: card.at || Date.now() });
    this.state.travelLog = this.state.travelLog.slice(0, 200);
    this.save();
  }

  /** Journal note for a visit that could not happen because nobody was home. */
  addReturnNote(toName, note) {
    this.addPostcard({
      kind: 'return',
      from: this.state.deviceName,
      fromInstance: this.state.instanceId,
      to: String(toName || '邻居'),
      note: String(note || 'TA 家的孩子不在家'),
      at: Date.now(),
    });
  }

  // ---- per-friend memories (local only) ------------------------------------
  /** One short fact the kid will remember about a friend, e.g. a game or a welcome. */
  rememberFriend(peerInstanceId, fact = {}) {
    const id = String(peerInstanceId || '').trim();
    if (!id) return null;
    const text = String(fact.text ?? '').replace(/[\r\n\t\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!text) return null;
    if (!this.state.friendMemories || typeof this.state.friendMemories !== 'object') this.state.friendMemories = {};
    const peer = this.state.peers?.[id] || {};
    const prev = this.state.friendMemories[id] || {};
    const name = String(fact.name || prev.name || peer.alias || peer.deviceName || '朋友').slice(0, 40);
    const kidName = String(fact.kidName || prev.kidName || peer.kidName || '').slice(0, 24);
    const facts = Array.isArray(prev.facts) ? prev.facts.slice() : [];
    const at = Number(fact.at) || Date.now();
    // Do not store the same sentence twice in a row (e.g. retried or repeated events).
    if (facts.length && facts[facts.length - 1].text === text) {
      facts[facts.length - 1].at = at;
    } else {
      facts.push({ kind: String(fact.kind || 'note').slice(0, 16), text, at });
    }
    const entry = {
      name,
      kidName,
      facts: facts.slice(-16),
      visitCount: Number(prev.visitCount) || 0,
      lastVisitAt: Number(prev.lastVisitAt) || 0,
      updatedAt: at,
    };
    this.state.friendMemories[id] = entry;
    this.save();
    return entry;
  }

  /** Mark a finished visit on the friend's memory (counts + names). */
  rememberFriendVisitEnd(peerInstanceId, info = {}) {
    const id = String(peerInstanceId || '').trim();
    if (!id) return null;
    if (!this.state.friendMemories || typeof this.state.friendMemories !== 'object') this.state.friendMemories = {};
    const peer = this.state.peers?.[id] || {};
    const prev = this.state.friendMemories[id] || { facts: [] };
    const at = Date.now();
    this.state.friendMemories[id] = {
      name: String(info.name || prev.name || peer.alias || peer.deviceName || '朋友').slice(0, 40),
      kidName: String(info.kidName || prev.kidName || peer.kidName || '').slice(0, 24),
      facts: Array.isArray(prev.facts) ? prev.facts.slice(-16) : [],
      visitCount: (Number(prev.visitCount) || 0) + 1,
      lastVisitAt: Number(info.at) || at,
      updatedAt: at,
    };
    this.save();
    return this.state.friendMemories[id];
  }

  /** Recent shared memories with one friend as prompt-ready lines. */
  friendMemoryDigest(peerInstanceId, limit = 6) {
    const entry = this.state.friendMemories?.[peerInstanceId];
    if (!entry || !Array.isArray(entry.facts) || !entry.facts.length) return '';
    return entry.facts.slice(-Math.max(1, limit)).map((f) => '- ' + f.text).join('\n');
  }

  // ---- live visit activity (local only) -------------------------------------
  startVisitActivity(info = {}) {
    this.state.visitActivity = {
      migrationId: String(info.migrationId || ''),
      peerInstanceId: String(info.peerInstanceId || ''),
      peerName: String(info.peerName || '邻居').slice(0, 24),
      kidName: String(info.kidName || '').slice(0, 24),
      hostKidName: String(info.hostKidName || '朋友').slice(0, 24),
      startedAt: Number(info.startedAt) || Date.now(),
      updatedAt: Date.now(),
      current: { kind: 'arriving', text: '正在去串门的路上', at: Date.now() },
      lines: [],
    };
    this.save();
    return this.state.visitActivity;
  }

  /** Append one line to the live visit feed; also moves the "正在…" status along. */
  recordVisitActivity(entry = {}) {
    const a = this.state.visitActivity;
    if (!a) return null;
    const text = String(entry.text ?? '').replace(/[\r\n\t\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!text) return null;
    const at = Number(entry.at) || Date.now();
    const role = entry.role === 'kid' ? 'kid' : 'friend';
    const line = {
      role,
      name: String(entry.name || (role === 'kid' ? a.kidName : a.hostKidName) || '朋友').slice(0, 24),
      text,
      kind: String(entry.kind || 'chat').slice(0, 16),
      at,
    };
    a.lines = [...(Array.isArray(a.lines) ? a.lines : []), line].slice(-8);
    a.updatedAt = at;
    const currentText = String(entry.currentText ?? text).slice(0, 80);
    a.current = { kind: String(entry.currentKind || entry.kind || 'chat').slice(0, 16), text: currentText, at };
    this.save();
    return a;
  }

  setVisitActivityCurrent(kind, text) {
    const a = this.state.visitActivity;
    if (!a) return null;
    a.current = { kind: String(kind || 'chat').slice(0, 16), text: String(text || '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 80), at: Date.now() };
    a.updatedAt = Date.now();
    this.save();
    return a;
  }

  clearVisitActivity() {
    if (this.state.visitActivity !== null) {
      this.state.visitActivity = null;
      this.save();
    }
  }

  queueMessage(message) {
    this.state.pendingMessages.push({ ...message, queuedAt: Date.now() });
    this.state.pendingMessages = this.state.pendingMessages.slice(-200);
    this.save();
  }

  takePendingMessages(instanceId) {
    const out = this.state.pendingMessages.filter((m) => !instanceId || m.to?.instanceId === instanceId);
    this.state.pendingMessages = this.state.pendingMessages.filter((m) => !out.includes(m));
    this.save();
    return out;
  }
}
