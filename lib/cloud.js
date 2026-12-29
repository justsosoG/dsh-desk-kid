/**
 * Cloud backup client for dsh-desk-kid.
 *
 * End-to-end encrypted: the kid projection (whitelist fields only) is gzipped, encrypted
 * with AES-256-GCM (key derived from the account password in the browser-side/desktop
 * plugin) and uploaded as an opaque blob. The server only ever sees ciphertext.
 *
 * One kid lives on one machine at a time: the account's kid record has a homeDeviceId +
 * leaseEpoch; uploading from another device is refused (403 not-home) and a new machine
 * takes over with POST /v1/kid/claim. The old machine notices on its next 60s lease poll
 * and clears its local kid (auto-unadopt).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

// v2 adds preferences (policy / size / favorite model), friendMemories and visitOpenings.
// v1 snapshots remain restorable: fields they do not contain keep the local defaults.
export const CLOUD_SCHEMA_VERSION = 2;
export const CLOUD_DEBOUNCE_MS = 30_000;
export const CLOUD_FALLBACK_MS = 10 * 60_000;
export const CLOUD_LEASE_POLL_MS = 60_000;

const sha256hex = (data) => createHash('sha256').update(data).digest('hex');
const b64 = (buf) => Buffer.from(buf).toString('base64');
const fromB64 = (s) => Buffer.from(String(s || ''), 'base64');

function defaultTokenStats() {
  return {
    calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, last: null,
    portrait: { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, lastAt: 0, lastTotalTokens: 0 },
    parent: { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, lastAt: 0, lastTotalTokens: 0 },
    peers: {},
  };
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Everything the household tuned for this kid (not network/device config). */
export function cloudPreferences(state) {
  const fm = state.favoriteModel && typeof state.favoriteModel === 'object' ? state.favoriteModel : {};
  const provider = String(fm.provider || '').trim().slice(0, 120);
  const model = String(fm.model || '').trim().slice(0, 200);
  return {
    allowIncoming: state.allowIncoming !== false,
    allowOutgoing: state.allowOutgoing !== false,
    autoRoam: state.autoRoam === true,
    autoRoamAfterMinutes: clampInt(state.autoRoamAfterMinutes, 1, 1440, 30),
    autoVisitMinutes: clampInt(state.autoVisitMinutes, 1, 1440, 20),
    chatMaxRounds: clampInt(state.chatMaxRounds, 1, 20, 6),
    visitPlayMinutes: clampInt(state.visitPlayMinutes, 1, 60, 3),
    dndEnabled: state.dndEnabled === true,
    workLinkEnabled: state.workLinkEnabled !== false,
    favoriteModel: provider && model ? { provider, model } : null,
    petSize: clampInt(state.petSize, 260, 720, 462),
  };
}

/** Shared memories with friends, sanitized and bounded (max 60 friends × 16 facts). */
export function cleanFriendMemories(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, entry] of Object.entries(raw).slice(0, 80)) {
    if (typeof id !== 'string' || !id || id.length > 100 || !entry || typeof entry !== 'object') continue;
    const facts = (Array.isArray(entry.facts) ? entry.facts : []).slice(-16)
      .map((f) => ({
        kind: String(f?.kind || 'note').slice(0, 16),
        text: String(f?.text ?? '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 160),
        at: Number(f?.at) || 0,
      }))
      .filter((f) => f.text);
    out[id] = {
      name: String(entry.name || '').slice(0, 40),
      kidName: String(entry.kidName || '').slice(0, 24),
      facts,
      visitCount: clampInt(entry.visitCount, 0, 100000, 0),
      lastVisitAt: Number(entry.lastVisitAt) || 0,
      updatedAt: Number(entry.updatedAt) || 0,
    };
  }
  return out;
}

/** Recent visit-opening history, sanitized and bounded (last 8). */
export function cleanVisitOpenings(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-8).map((x) => ({
    seed: String(x?.seed || '').slice(0, 24),
    text: String(x?.text ?? '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 120),
    at: Number(x?.at) || 0,
  })).filter((x) => x.text);
}

/** Whitelist of what travels to the cloud. Never includes keys/tokens/peers/device identity/transient visit state. */
export function kidProjection(state) {
  const pet = (Array.isArray(state.localPets) && state.localPets[0]) || {};
  return {
    schemaVersion: CLOUD_SCHEMA_VERSION,
    adopted: true,
    adoptedAt: Number(state.adoptedAt) || 0,
    kidId: String(state.kidId || ''),
    pet: {
      name: String(pet.name || '大肥鱼').slice(0, 24),
      species: String(pet.species || 'whale').slice(0, 24),
      skin: String(pet.skin || 'azure').slice(0, 16),
      kind: String(pet.kind || 'whale').slice(0, 16),
      color: String(pet.color || '#5bb8e6').slice(0, 16),
    },
    personality: typeof state.personality === 'string' ? state.personality : '',
    parentTitle: String(state.parentTitle || '家长').slice(0, 8),
    kidMemory: Array.isArray(state.kidMemory) ? state.kidMemory.slice(-80) : [],
    portrait: state.portrait && typeof state.portrait === 'object' ? state.portrait : {},
    petStats: state.petStats && typeof state.petStats === 'object' ? state.petStats : {},
    friendships: state.friendships && typeof state.friendships === 'object' ? state.friendships : {},
    travelLog: Array.isArray(state.travelLog) ? state.travelLog.slice(0, 200) : [],
    tokenStats: state.tokenStats && typeof state.tokenStats === 'object' ? state.tokenStats : defaultTokenStats(),
    // v2: household preferences + the kid's social memory (all encrypted, local-only otherwise).
    preferences: cloudPreferences(state),
    friendMemories: cleanFriendMemories(state.friendMemories),
    visitOpenings: cleanVisitOpenings(state.visitOpenings),
  };
}

/** Write a decrypted projection back into the local state (call identity.save() afterwards). */
export function applyProjection(state, proj) {
  if (!proj || typeof proj !== 'object') throw new Error('bad-projection');
  const pet = proj.pet && typeof proj.pet === 'object' ? proj.pet : {};
  state.adopted = true;
  state.adoptedAt = Number(proj.adoptedAt) || Date.now();
  state.kidId = String(proj.kidId || state.kidId || '');
  state.localPets = [{
    id: 'main',
    name: String(pet.name || '大肥鱼').slice(0, 24),
    kind: ['whale', 'cat', 'blob'].includes(pet.kind) ? pet.kind : 'whale',
    color: /^#[0-9a-fA-F]{6}$/.test(String(pet.color || '')) ? pet.color : '#5bb8e6',
    skin: String(pet.skin || 'azure').slice(0, 16),
    species: String(pet.species || 'whale').slice(0, 24),
  }];
  state.personality = typeof proj.personality === 'string' ? proj.personality.slice(0, 2000) : '';
  state.parentTitle = typeof proj.parentTitle === 'string' && proj.parentTitle.trim() ? proj.parentTitle.trim().slice(0, 8) : '家长';
  state.kidMemory = (Array.isArray(proj.kidMemory) ? proj.kidMemory : []).slice(-80)
    .filter((m) => m && (m.role === 'parent' || m.role === 'kid') && typeof m.text === 'string' && m.text)
    .map((m) => ({ role: m.role, text: String(m.text).slice(0, 400), at: Number(m.at) || 0 }));
  state.portrait = proj.portrait && typeof proj.portrait === 'object'
    ? { text: '', updatedAt: 0, summarizedThrough: 0, summarizeEveryDays: 7, enabled: true, ...proj.portrait }
    : { text: '', updatedAt: 0, summarizedThrough: 0, summarizeEveryDays: 7, enabled: true };
  state.petStats = proj.petStats && typeof proj.petStats === 'object'
    ? { affection: 0, feedCount: 0, lastFedAt: 0, ...proj.petStats }
    : { affection: 0, feedCount: 0, lastFedAt: 0 };
  state.friendships = proj.friendships && typeof proj.friendships === 'object' && !Array.isArray(proj.friendships) ? { ...proj.friendships } : {};
  state.travelLog = Array.isArray(proj.travelLog) ? proj.travelLog.slice(0, 200) : [];
  state.tokenStats = proj.tokenStats && typeof proj.tokenStats === 'object' ? { ...defaultTokenStats(), ...proj.tokenStats } : defaultTokenStats();
  // v2 snapshots carry preferences and social memory. Older v1 snapshots do not: leave the
  // local preferences / memories untouched instead of resetting them to defaults.
  if (proj.preferences && typeof proj.preferences === 'object' && !Array.isArray(proj.preferences)) {
    const p = proj.preferences;
    for (const k of ['allowIncoming', 'allowOutgoing', 'autoRoam', 'dndEnabled', 'workLinkEnabled']) {
      if (typeof p[k] === 'boolean') state[k] = p[k];
    }
    if (Number.isFinite(Number(p.autoRoamAfterMinutes))) state.autoRoamAfterMinutes = clampInt(p.autoRoamAfterMinutes, 1, 1440, 30);
    if (Number.isFinite(Number(p.autoVisitMinutes))) state.autoVisitMinutes = clampInt(p.autoVisitMinutes, 1, 1440, 20);
    if (Number.isFinite(Number(p.chatMaxRounds))) state.chatMaxRounds = clampInt(p.chatMaxRounds, 1, 20, 6);
    if (Number.isFinite(Number(p.visitPlayMinutes))) state.visitPlayMinutes = clampInt(p.visitPlayMinutes, 1, 60, 3);
    if (Number.isFinite(Number(p.petSize))) state.petSize = clampInt(p.petSize, 260, 720, 462);
    if (p.favoriteModel === null) state.favoriteModel = { provider: '', model: '' };
    else if (p.favoriteModel && typeof p.favoriteModel === 'object') {
      const provider = String(p.favoriteModel.provider || '').trim().slice(0, 120);
      const model = String(p.favoriteModel.model || '').trim().slice(0, 200);
      state.favoriteModel = provider && model ? { provider, model } : { provider: '', model: '' };
    }
  }
  if (proj.friendMemories && typeof proj.friendMemories === 'object' && !Array.isArray(proj.friendMemories)) {
    state.friendMemories = cleanFriendMemories(proj.friendMemories);
  }
  if (Array.isArray(proj.visitOpenings)) state.visitOpenings = cleanVisitOpenings(proj.visitOpenings);
  // Transient household/visit state belongs to the previous machine, not to the kid record.
  state.bubbles = [];
  state.guests = [];
  state.incomingVisits = { visits: {} };
  state.outgoingVisits = {};
  state.pendingMessages = [];
  state.visitActivity = null;
  state.pendingUpgrade = null;
}

/** scrypt on the client: authKey proves the password to the server, encKey never leaves the plugin. */
export function deriveKeys(password, saltAuth, saltEnc) {
  const pw = Buffer.from(String(password), 'utf8');
  return {
    authKey: scryptSync(pw, Buffer.from(saltAuth), 32, { N: 16384, r: 8, p: 1 }),
    encKey: scryptSync(pw, Buffer.from(saltEnc), 32, { N: 16384, r: 8, p: 1 }),
  };
}

export function aadFor(kidId, revision, schemaVersion) {
  return Buffer.from(`deskid:v1|${kidId}|${revision}|${schemaVersion}`, 'utf8');
}

/** gzip → AES-256-GCM. Blob layout: [0x01][12B nonce][16B tag][ciphertext]. */
export function encodeBlob(projection, { encKey, kidId, revision, schemaVersion }) {
  const plain = Buffer.from(JSON.stringify(projection), 'utf8');
  const gz = gzipSync(plain, { level: 6 });
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encKey, nonce);
  cipher.setAAD(aadFor(kidId, revision, schemaVersion));
  const ct = Buffer.concat([cipher.update(gz), cipher.final()]);
  const blob = Buffer.concat([Buffer.from([1]), nonce, cipher.getAuthTag(), ct]);
  return { blob, blobSha: sha256hex(blob), plainHash: sha256hex(plain) };
}

export function decodeBlob(blob, { encKey, kidId, revision, schemaVersion }) {
  if (!Buffer.isBuffer(blob) || blob.length < 30 || blob[0] !== 1) throw new Error('bad-blob-format');
  const nonce = blob.subarray(1, 13);
  const tag = blob.subarray(13, 29);
  const ct = blob.subarray(29);
  const decipher = createDecipheriv('aes-256-gcm', encKey, nonce);
  decipher.setAAD(aadFor(kidId, revision, schemaVersion));
  decipher.setAuthTag(tag);
  const gz = Buffer.concat([decipher.update(ct), decipher.final()]);
  return JSON.parse(gunzipSync(gz).toString('utf8'));
}

function cloudFile(identity) {
  return join(dirname(identity.file), 'cloud.json');
}

export function createCloud({ identity, config, log = () => {}, fetchImpl = null, now = () => Date.now() }) {
  const file = cloudFile(identity);
  let saved = {};
  try { if (existsSync(file)) saved = JSON.parse(readFileSync(file, 'utf8')) || {}; } catch { saved = {}; }
  const cfgUrl = String(config?.cloudBaseUrl || '').trim().replace(/\/+$/, '');
  let state = {
    baseUrl: cfgUrl || String(saved.baseUrl || '').replace(/\/+$/, '') || 'https://gw.qinghuan.fun/deskid',
    username: String(saved.username || ''),
    token: String(saved.token || ''),
    encKey: String(saved.encKey || ''),
    lastRevision: Number(saved.lastRevision) || 0,
    lastHash: String(saved.lastHash || ''),
    lastSyncedAt: Number(saved.lastSyncedAt) || 0,
    lastAttemptAt: Number(saved.lastAttemptAt) || 0,
    lastError: String(saved.lastError || ''),
    state: String(saved.state || ''),
    paused: saved.paused === true,
    summary: saved.summary && typeof saved.summary === 'object' ? saved.summary : null,
    movedAwayAt: Number(saved.movedAwayAt) || 0,
  };
  if (cfgUrl && saved.baseUrl && saved.baseUrl !== cfgUrl) {
    // The configured endpoint wins; the old token is for another server.
    state.token = ''; state.encKey = ''; state.lastRevision = 0; state.lastHash = ''; state.summary = null;
  }
  let timer = null;
  let busy = false;
  let checkAt = 0;
  let dirty = false;
  let dirtySince = 0;
  let jitter = 0;
  let lastFallbackAt = 0;
  let lastLeasePoll = 0;
  let leaseJitter = Math.floor(Math.random() * 8000);
  let nextAttemptAt = 0;
  let backoffMs = 5000;
  let bootAt = 0;
  let kickedAt = 0;

  function persist() {
    try {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({
        baseUrl: state.baseUrl, username: state.username, token: state.token, encKey: state.encKey,
        lastRevision: state.lastRevision, lastHash: state.lastHash, lastSyncedAt: state.lastSyncedAt,
        lastAttemptAt: state.lastAttemptAt, lastError: state.lastError, state: state.state, paused: state.paused,
        summary: state.summary, movedAwayAt: state.movedAwayAt,
      }, null, 2), { encoding: 'utf8', mode: 0o600 });
      chmodSync(tmp, 0o600);
      renameSync(tmp, file);
    } catch (error) { log('warn', `[dsh-desk-kid] cloud config save failed: ${error?.message || error}`); }
  }

  const encKeyBuf = () => (state.encKey ? fromB64(state.encKey) : null);
  const loggedIn = () => Boolean(state.token && state.encKey);
  const localKidId = () => (identity.isAdopted() ? String(identity.state.kidId || '') : '');
  const localKidName = () => {
    const p = identity.state.localPets?.[0];
    return p?.name || '大肥鱼';
  };
  const projectionHash = () => {
    if (!identity.isAdopted()) return '';
    try { return sha256hex(Buffer.from(JSON.stringify(kidProjection(identity.state)), 'utf8')); } catch { return ''; }
  };

  async function request(method, path, { token = state.token, body, timeoutMs = 20000 } = {}) {
    const doFetch = fetchImpl || fetch;
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), timeoutMs);
    t.unref?.();
    try {
      const headers = {};
      if (token) headers.authorization = `Bearer ${token}`;
      if (body !== undefined) headers['content-type'] = 'application/json';
      const res = await doFetch(`${state.baseUrl}${path}`, {
        method, headers, signal: controller.signal,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      let json = null;
      try { json = await res.json(); } catch { json = null; }
      return { status: res.status, body: json || {} };
    } catch (error) {
      const reason = error?.name === 'AbortError' ? 'timeout' : 'network';
      return { status: 0, body: { ok: false, reason }, error: String(error?.message || error) };
    } finally { clearTimeout(t); }
  }

  function setSummaryFromLogin(kid) {
    state.summary = kid && typeof kid === 'object' ? {
      kidId: kid.kidId, revision: Number(kid.revision) || 0, schemaVersion: Number(kid.schemaVersion) || 0,
      meta: kid.meta || {}, size: Number(kid.size) || 0, home: Boolean(kid.home),
      homeDeviceId: kid.homeDeviceId || '', homeDeviceName: kid.homeDeviceName || '', homeSince: Number(kid.homeSince) || 0,
      updatedAt: Number(kid.updatedAt) || 0, leaseEpoch: Number(kid.leaseEpoch) || 0,
    } : null;
  }

  async function refreshSummary() {
    const res = await request('GET', '/v1/kid');
    if (res.status === 200 && res.body?.ok) {
      setSummaryFromLogin(res.body.kid || null);
      if (state.summary && state.summary.home && state.summary.kidId === localKidId()) state.lastRevision = state.summary.revision;
      return { ok: true };
    }
    if (res.status === 401) { state.token = ''; state.lastError = '登录已过期，请重新登录'; persist(); return { ok: false, reason: 'unauthorized' }; }
    if (res.status === 0) return { ok: false, reason: res.body?.reason || 'network' };
    return { ok: false, reason: res.body?.reason || `http-${res.status}` };
  }

  function computeState() {
    if (!loggedIn()) return /登录已过期/.test(state.lastError) ? 'auth-expired' : 'logged-out';
    if (state.movedAwayAt) return 'moved-away';
    const adopted = identity.isAdopted();
    const lid = localKidId();
    const s = state.summary;
    if (s && !adopted) return 'cloud-only';
    if (s && adopted && s.kidId !== lid) return 'conflict';
    if (s && adopted && s.kidId === lid && !s.home) return 'elsewhere';
    if (state.paused) return 'paused';
    if (dirty) return 'dirty';
    return 'synced';
  }

  function status() {
    const adopted = identity.isAdopted();
    const lid = localKidId();
    const s = state.summary;
    const st = computeState();
    return {
      baseUrl: state.baseUrl,
      loggedIn: loggedIn(),
      username: state.username,
      state: st,
      paused: state.paused,
      lastSyncedAt: state.lastSyncedAt,
      lastAttemptAt: state.lastAttemptAt,
      lastError: state.lastError,
      lastRevision: state.lastRevision,
      movedAwayAt: state.movedAwayAt,
      local: { adopted, kidId: lid, kidName: adopted ? localKidName() : '' },
      cloud: s ? {
        kidId: s.kidId, revision: s.revision, home: s.home, homeDeviceName: s.homeDeviceName, meta: s.meta || {}, size: s.size || 0, updatedAt: s.updatedAt || 0,
      } : null,
      conflict: Boolean(s && adopted && s.kidId !== lid),
      canRestore: Boolean(loggedIn() && s && (!adopted || s.kidId !== lid || !s.home)),
      canUploadNow: Boolean(loggedIn() && adopted && !state.paused),
    };
  }

  function notifyChange() {
    if (!loggedIn() || !identity.isAdopted()) return;
    if (dirty) return;
    dirty = true;
    dirtySince = now();
    jitter = Math.floor(Math.random() * 8000);
  }

  function scheduleKick(delay = 4000) { kickedAt = now() + delay; }

  // ------------------------------------------------------------------ auth

  async function finishLogin(username, keys, existingKid) {
    state.username = username;
    state.encKey = b64(keys.encKey);
    setSummaryFromLogin(existingKid || null);
    state.lastError = '';
    state.movedAwayAt = 0;
    state.lastAttemptAt = 0;
    const adopted = identity.isAdopted();
    const lid = localKidId();
    if (existingKid && (!adopted || existingKid.kidId !== lid)) {
      // Cloud has a kid but local doesn't (or it's a different kid): wait for the user's choice.
      state.lastRevision = existingKid.revision;
      state.lastHash = '';
    } else if (existingKid && existingKid.home) {
      state.lastRevision = existingKid.revision;
      state.lastHash = projectionHash();
    } else {
      state.lastRevision = existingKid ? existingKid.revision : 0;
      if (!existingKid) state.lastHash = '';
    }
    persist();
    if (!existingKid && adopted) scheduleKick();
    else if (existingKid && adopted && existingKid.kidId === lid && existingKid.home && projectionHash() !== state.lastHash) notifyChange();
    return { ok: true, status: status() };
  }

  async function loginWithKeys(username, keys) {
    const res = await request('POST', '/v1/auth/login', {
      token: '',
      body: { username, authKey: b64(keys.authKey), deviceId: identity.state.instanceId, deviceName: identity.state.deviceName },
    });
    if (res.status !== 200 || !res.body?.ok) {
      return { ok: false, reason: res.status === 0 ? 'network' : (res.body?.reason || 'login-failed'), message: res.status === 401 ? '用户名或密码不对' : res.status === 429 ? '尝试次数过多，请稍后再试' : res.status === 0 ? '连不上云端服务' : '登录失败' };
    }
    state.token = res.body.token;
    return finishLogin(res.body.username || username, keys, res.body.kid || null);
  }

  async function register({ username, password, code = '' }) {
    username = String(username || '').trim();
    if (!/^[A-Za-z0-9_]{3,32}$/.test(username)) return { ok: false, message: '用户名需为 3–32 位字母/数字/下划线' };
    if (String(password || '').length < 8) return { ok: false, message: '密码至少 8 位' };
    const saltAuth = randomBytes(16);
    const saltEnc = randomBytes(16);
    const keys = deriveKeys(password, saltAuth, saltEnc);
    const res = await request('POST', '/v1/auth/register', {
      token: '',
      body: { username, authKey: b64(keys.authKey), saltAuth: b64(saltAuth), saltEnc: b64(saltEnc), ...(code ? { code: String(code) } : {}) },
    });
    if (res.status === 200 && res.body?.ok) return loginWithKeys(username, keys);
    const map = { 'username-taken': '这个用户名已经被注册了', 'registration-closed': '管理员暂时关闭了注册', 'bad-invite-code': '邀请码不对', 'bad-username': '用户名需为 3–32 位字母/数字/下划线', 'rate-limited': '操作太频繁，请稍后再试' };
    return { ok: false, reason: res.body?.reason || 'register-failed', message: res.status === 0 ? '连不上云端服务' : (map[res.body?.reason] || '注册失败') };
  }

  async function login({ username, password }) {
    username = String(username || '').trim();
    if (!username || !password) return { ok: false, message: '请输入用户名和密码' };
    const paramsRes = await request('GET', `/v1/auth/params?username=${encodeURIComponent(username)}`, { token: '' });
    if (paramsRes.status !== 200 || !paramsRes.body?.ok) return { ok: false, message: paramsRes.status === 0 ? '连不上云端服务' : '登录失败' };
    const keys = deriveKeys(password, fromB64(paramsRes.body.saltAuth), fromB64(paramsRes.body.saltEnc));
    return loginWithKeys(username, keys);
  }

  async function logout() {
    try { if (state.token) await request('POST', '/v1/auth/logout', { timeoutMs: 5000 }); } catch { /* ignore */ }
    state.token = ''; state.encKey = ''; state.lastRevision = 0; state.lastHash = ''; state.summary = null;
    state.lastError = ''; state.movedAwayAt = 0; state.state = ''; state.lastSyncedAt = 0;
    dirty = false; dirtySince = 0;
    persist();
    return { ok: true, status: status() };
  }

  // ------------------------------------------------------------------ sync

  async function handleMovedAway() {
    try { await refreshSummary(); } catch { /* ignore */ }
    const oldName = localKidName();
    identity.clearKidForMove();
    state.movedAwayAt = now();
    state.lastError = '';
    state.lastRevision = 0; state.lastHash = ''; dirty = false; dirtySince = 0;
    state.state = 'moved-away';
    persist();
    log('info', `[dsh-desk-kid] cloud: ${oldName} moved to another machine; this device auto-unadopted`);
    return { ok: true };
  }

  async function runUpload(reason = 'auto') {
    if (busy) return { ok: false, reason: 'busy' };
    if (!loggedIn() || !identity.isAdopted()) return { ok: false, reason: 'not-ready' };
    busy = true;
    const wasDirty = dirty;
    try {
      const kidId = localKidId();
      // Refresh the server-side state first (cheap) so revision / ownership checks are current.
      if (!state.summary || !state._freshAt || now() - state._freshAt > 30_000) {
        await refreshSummary();
        state._freshAt = now();
      }
      if (!loggedIn()) return { ok: false, reason: 'unauthorized' };
      const s = state.summary;
      if (s && s.kidId !== kidId) { state.lastError = '云端已有另一个孩子，请先在设置里选择恢复或替换'; persist(); return { ok: false, reason: 'conflict' }; }
      if (s && !s.home) return { ok: false, reason: 'elsewhere' };

      const proj = kidProjection(identity.state);
      const hash = sha256hex(Buffer.from(JSON.stringify(proj), 'utf8'));
      if (hash === state.lastHash && s && state.lastRevision === s.revision) {
        dirty = false; dirtySince = 0; state.lastError = ''; persist();
        return { ok: true, unchanged: true };
      }
      let baseRevision = s ? Number(s.revision) : 0;
      const meta = {
        kidName: proj.pet.name, species: proj.pet.species, skin: proj.pet.skin,
        memoryCount: proj.kidMemory.length, journalCount: proj.travelLog.length, updatedAt: now(),
      };
      for (let attempt = 0; attempt < 3; attempt++) {
        const revision = baseRevision + 1;
        const { blob, blobSha } = encodeBlob(proj, { encKey: encKeyBuf(), kidId, revision, schemaVersion: CLOUD_SCHEMA_VERSION });
        const res = await request('PUT', '/v1/kid', { body: { kidId, baseRevision, schemaVersion: CLOUD_SCHEMA_VERSION, blobSha, blob: b64(blob), meta } });
        if (res.status === 200 && res.body?.ok) {
          state.lastRevision = Number(res.body.revision) || revision;
          state.lastHash = hash;
          state.lastSyncedAt = now();
          state.lastAttemptAt = now();
          state.lastError = '';
          state.movedAwayAt = 0;
          state.summary = { kidId, revision: state.lastRevision, schemaVersion: CLOUD_SCHEMA_VERSION, meta, size: blob.length, home: true, homeDeviceId: identity.state.instanceId, homeDeviceName: identity.state.deviceName, updatedAt: now(), leaseEpoch: s?.leaseEpoch || 0 };
          state._freshAt = now();
          dirty = false; dirtySince = 0; backoffMs = 5000; nextAttemptAt = 0;
          persist();
          if (reason !== 'auto') log('info', `[dsh-desk-kid] cloud backup ok (rev ${state.lastRevision}, ${blob.length} bytes)`);
          return { ok: true, revision: state.lastRevision };
        }
        if (res.status === 409) {
          await refreshSummary();
          const s2 = state.summary;
          if (s2 && s2.kidId === kidId && s2.home) { baseRevision = s2.revision; continue; }
          state.lastError = s2 && s2.kidId !== kidId ? '云端已有另一个孩子' : '同步冲突，请重试';
          persist();
          return { ok: false, reason: res.body?.reason || 'stale-revision' };
        }
        if (res.status === 403 && res.body?.reason === 'not-home' && wasDirty) {
          await handleMovedAway();
          return { ok: false, reason: 'not-home' };
        }
        if (res.status === 401) {
          state.token = ''; state.lastError = '登录已过期，请重新登录'; persist();
          return { ok: false, reason: 'unauthorized' };
        }
        const reasonText = res.status === 0 ? '连不上云端服务' : res.status === 429 ? '上传太频繁，稍后重试' : res.status === 413 ? '数据太大' : res.status === 503 ? '云端存储暂不可用（COS 可能还没配置）' : `上传失败（${res.body?.reason || res.status}）`;
        state.lastError = reasonText; state.lastAttemptAt = now();
        backoffMs = Math.min(300_000, backoffMs * 2); nextAttemptAt = now() + backoffMs;
        persist();
        return { ok: false, reason: 'upload-failed', message: reasonText };
      }
      return { ok: false, reason: 'stale-revision' };
    } catch (error) {
      state.lastError = String(error?.message || error).slice(0, 160);
      state.lastAttemptAt = now();
      backoffMs = Math.min(300_000, backoffMs * 2); nextAttemptAt = now() + backoffMs;
      persist();
      log('warn', `[dsh-desk-kid] cloud backup failed: ${error?.message || error}`);
      return { ok: false, reason: 'error', message: state.lastError };
    } finally {
      busy = false;
    }
  }

  async function backupNow() {
    if (!loggedIn()) return { ok: false, message: '请先登录云端账号' };
    if (!identity.isAdopted()) return { ok: false, message: '家里还没有孩子' };
    if (state.summary && state.summary.kidId !== localKidId()) return { ok: false, message: '云端已有另一个孩子，请先在设置里选择恢复或替换' };
    const wasPaused = state.paused;
    if (wasPaused) { /* manual backup is allowed while auto-backup is paused */ }
    const res = await runUpload('manual');
    if (res.ok) return { ok: true, message: res.unchanged ? '云端已是最新' : `备份完成（版本 ${res.revision}）` };
    if (res.reason === 'not-home') return { ok: false, message: '孩子已经搬到另一台电脑了' };
    if (res.reason === 'elsewhere') return { ok: false, message: '孩子现在住在另一台电脑上，先点「搬到这台」' };
    if (res.reason === 'conflict') return { ok: false, message: '云端已有另一个孩子' };
    return { ok: false, message: res.message || state.lastError || '备份失败' };
  }

  async function pollLease() {
    if (busy) return;
    if (!loggedIn() || !identity.isAdopted()) return;
    const s = state.summary;
    if (!s || s.kidId !== localKidId() || !s.home) return;
    busy = true;
    try {
      const res = await request('GET', '/v1/kid/home', { timeoutMs: 10000 });
      if (res.status === 401) { state.token = ''; state.lastError = '登录已过期，请重新登录'; persist(); return; }
      if (res.status !== 200 || !res.body?.ok) return;
      // We believed we were home. Anything else means the account owner moved the kid
      // away (another device claimed it) or replaced/deleted the cloud record.
      const stillOurs = res.body.hasKid === true && res.body.home === true && (!res.body.kidId || res.body.kidId === localKidId());
      if (!stillOurs) {
        await handleMovedAway();
      } else {
        state.summary = { ...(state.summary || {}), home: true, revision: Number(res.body.revision) || s.revision, leaseEpoch: Number(res.body.leaseEpoch) || 0 };
        persist();
      }
    } catch { /* ignore */ } finally { busy = false; }
  }

  async function restoreFromCloud() {
    if (!loggedIn()) return { ok: false, message: '请先登录云端账号' };
    const res = await request('POST', '/v1/kid/claim', { body: { confirm: true }, timeoutMs: 30000 });
    if (res.status === 404) return { ok: false, message: '云端还没有孩子的档案' };
    if (res.status === 403 || res.status === 401) return { ok: false, message: res.status === 401 ? '登录已过期' : '没有权限' };
    if (res.status !== 200 || !res.body?.ok) return { ok: false, message: res.status === 503 ? '云端存储暂不可用' : `恢复失败（${res.body?.reason || res.status}）` };
    const { kidId, revision, schemaVersion, blobSha, blob } = res.body;
    try {
      let raw;
      try { raw = Buffer.from(String(blob || ''), 'base64'); } catch { return { ok: false, message: '云端数据格式不对' }; }
      if (sha256hex(raw) !== String(blobSha || '').toLowerCase()) return { ok: false, message: '云端数据校验失败' };
      const proj = decodeBlob(raw, { encKey: encKeyBuf(), kidId, revision, schemaVersion });
      if (String(proj?.kidId || '') !== kidId) return { ok: false, message: '云端数据校验失败' };
      const prevKid = identity.isAdopted() ? localKidName() : '';
      const prevId = identity.state.kidId;
      if (identity.isAdopted() && prevId && prevId !== kidId) {
        // Replacing a different local kid: clear its cloud-irrelevant transient state first.
        identity.clearKidForMove();
      }
      applyProjection(identity.state, proj);
      identity.state.kidId = kidId;
      identity.save();
      state.lastRevision = Number(revision) || 1;
      state.lastHash = projectionHash();
      state.lastSyncedAt = now();
      state.lastError = '';
      state.movedAwayAt = 0;
      state.summary = { kidId, revision: Number(revision) || 1, schemaVersion: Number(schemaVersion) || CLOUD_SCHEMA_VERSION, meta: res.body.meta || {}, size: raw.length, home: true, homeDeviceId: identity.state.instanceId, homeDeviceName: identity.state.deviceName, updatedAt: Number(res.body.meta?.updatedAt) || now(), leaseEpoch: Number(res.body.leaseEpoch) || 0 };
      state._freshAt = now();
      dirty = false; dirtySince = 0;
      persist();
      log('info', `[dsh-desk-kid] cloud kid restored: ${identity.state.localPets?.[0]?.name} (rev ${revision})`);
      return { ok: true, message: `「${identity.state.localPets?.[0]?.name || '孩子'}」已经到家啦`, kidName: identity.state.localPets?.[0]?.name || '', replaced: Boolean(prevKid && prevId !== kidId) };
    } catch (error) {
      return { ok: false, message: `恢复失败：云端数据解不开（${error?.message || error}）` };
    }
  }

  async function replaceCloud() {
    if (!loggedIn()) return { ok: false, message: '请先登录云端账号' };
    if (!identity.isAdopted()) return { ok: false, message: '家里还没有孩子，没东西可替换' };
    const kidId = localKidId();
    if (!kidId) return { ok: false, message: '孩子缺少 kidId，请重试' };
    const proj = kidProjection(identity.state);
    const revision = 1;
    const { blob, blobSha } = encodeBlob(proj, { encKey: encKeyBuf(), kidId, revision, schemaVersion: CLOUD_SCHEMA_VERSION });
    const meta = { kidName: proj.pet.name, species: proj.pet.species, skin: proj.pet.skin, memoryCount: proj.kidMemory.length, journalCount: proj.travelLog.length, updatedAt: now() };
    const res = await request('POST', '/v1/kid/replace', { body: { kidId, schemaVersion: CLOUD_SCHEMA_VERSION, blobSha, blob: b64(blob), meta }, timeoutMs: 30000 });
    if (res.status !== 200 || !res.body?.ok) {
      return { ok: false, message: res.status === 0 ? '连不上云端服务' : res.status === 503 ? '云端存储暂不可用' : `替换失败（${res.body?.reason || res.status}）` };
    }
    state.lastRevision = Number(res.body.revision) || 1;
    state.lastHash = sha256hex(Buffer.from(JSON.stringify(proj), 'utf8'));
    state.lastSyncedAt = now();
    state.lastError = '';
    state.movedAwayAt = 0;
    state.summary = { kidId, revision: state.lastRevision, schemaVersion: CLOUD_SCHEMA_VERSION, meta, size: blob.length, home: true, homeDeviceId: identity.state.instanceId, homeDeviceName: identity.state.deviceName, updatedAt: now(), leaseEpoch: 0 };
    state._freshAt = now();
    dirty = false; dirtySince = 0;
    persist();
    return { ok: true, message: '已用本机孩子替换云端档案' };
  }

  async function deleteCloudKid() {
    if (!loggedIn()) return { ok: false, message: '请先登录云端账号' };
    const res = await request('DELETE', '/v1/kid', { body: {} });
    if (res.status === 404) { state.summary = null; persist(); return { ok: true, message: '云端本来就没有档案' }; }
    if (res.status === 403) return { ok: false, message: '孩子现在住在另一台电脑上，只能在那台电脑上删除云端档案' };
    if (res.status !== 200 || !res.body?.ok) return { ok: false, message: res.status === 0 ? '连不上云端服务' : `删除失败（${res.body?.reason || res.status}）` };
    state.summary = null; state.lastRevision = 0; state.lastHash = ''; dirty = false; dirtySince = 0;
    state.paused = true; // otherwise the next auto-backup would immediately re-upload the local kid
    state.lastError = '';
    persist();
    return { ok: true, message: '云端档案已删除；本地孩子保留，自动备份已暂停' };
  }

  async function setPaused(paused) {
    state.paused = Boolean(paused);
    if (!state.paused) {
      if (identity.isAdopted()) { dirty = true; dirtySince = now() - CLOUD_DEBOUNCE_MS + 3000; }
      scheduleKick(3000);
    }
    persist();
    return { ok: true, status: status() };
  }

  function tick() {
    if (busy) return;
    const t = now();
    if (bootAt && t >= bootAt) {
      bootAt = 0;
      if (loggedIn() && identity.isAdopted()) { checkAt = t; kickedAt = t + 2000; }
    }
    if (checkAt && t >= checkAt) {
      checkAt = 0;
      const h = projectionHash();
      if (h && h !== state.lastHash) {
        if (!dirty) { dirty = true; dirtySince = t; jitter = Math.floor(Math.random() * 8000); }
      } else if (!dirty) { dirty = false; dirtySince = 0; }
    }
    if (t - lastFallbackAt > CLOUD_FALLBACK_MS) {
      lastFallbackAt = t;
      if (loggedIn() && identity.isAdopted() && !state.paused) checkAt = t;
    }
    if (kickedAt && t >= kickedAt) {
      kickedAt = 0;
      if (loggedIn() && identity.isAdopted()) void runUpload('auto');
      return;
    }
    const sNow = state.summary;
    const canUpload = loggedIn() && identity.isAdopted() && !state.paused && !state.movedAwayAt
      && !(sNow && (sNow.kidId !== localKidId() || !sNow.home));
    if (canUpload && dirty && dirtySince && t - dirtySince >= CLOUD_DEBOUNCE_MS + jitter && t >= nextAttemptAt) {
      void runUpload('auto');
      return;
    }
    const s = state.summary;
    const leases = loggedIn() && identity.isAdopted() && s && s.kidId === localKidId() && s.home && !state.movedAwayAt;
    if (leases && t - lastLeasePoll >= CLOUD_LEASE_POLL_MS + leaseJitter) {
      lastLeasePoll = t;
      leaseJitter = Math.floor(Math.random() * 8000);
      void pollLease();
    }
  }

  function start() {
    if (timer) return;
    bootAt = now() + 12000;
    lastFallbackAt = now() - CLOUD_FALLBACK_MS + 20000; // first fallback check ~20s after boot
    timer = setInterval(tick, 1000);
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return {
    start, stop, status, notifyChange, register, login, logout, backupNow, restoreFromCloud, replaceCloud, deleteCloudKid, setPaused, pollLease, tick,
    get baseUrl() { return state.baseUrl; },
    get paused() { return state.paused; },
    _debug: () => ({ ...state, dirty, dirtySince }),
  };
}
