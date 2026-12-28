import type { FastifyInstance } from 'fastify';
import { randomUUID, randomBytes } from 'node:crypto';
import { config } from '../env.ts';
import { query, queryOne, execute, withTx, pool } from '../db.ts';
import { b64, fromB64, sha256hex, makeVerifier, safeEqualHex } from '../crypto.ts';
import { createSession, deleteSession, userFromRequest, type UserAuth } from '../auth.ts';
import { allowed } from '../ratelimit.ts';
import { getRegistration, getCosConfig, isCosConfigured } from '../settings.ts';
import { putBlob, getBlob, deleteBlobs, currentDriver, StorageUnavailableError } from '../storage.ts';

const USERNAME_RE = /^[A-Za-z0-9_]{3,32}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SNAPSHOTS_KEPT = 12;
const DAILY_KEEP_DAYS = 7;

function fail(reply: any, code: number, reason: string, extra: Record<string, any> = {}) {
  return reply.code(code).send({ ok: false, reason, ...extra });
}
function clientIp(req: any): string {
  return String(req.headers?.['x-forwarded-for'] || req.headers?.['x-real-ip'] || req.ip || 'unknown').split(',')[0].trim().slice(0, 64);
}
function parseKey(v: any, bytes: number): Buffer | null {
  if (typeof v !== 'string' || v.length > 256) return null;
  try {
    const buf = fromB64(v);
    return buf.length === bytes ? buf : null;
  } catch { return null; }
}
function cleanMeta(raw: any): Record<string, any> {
  const m = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out: Record<string, any> = {};
  const str = (k: string, max: number) => { if (typeof m[k] === 'string') out[k] = m[k].slice(0, max); };
  str('kidName', 40); str('species', 24); str('skin', 16);
  for (const k of ['memoryCount', 'journalCount', 'updatedAt']) {
    if (Number.isFinite(Number(m[k]))) out[k] = Math.max(0, Math.round(Number(m[k])));
  }
  return out;
}
function metaOut(v: any): any {
  if (typeof v === 'string') { try { return JSON.parse(v); } catch { return {}; } }
  return v || {};
}
function kidSummary(row: any, deviceId: string) {
  if (!row) return null;
  return {
    kidId: row.kid_id, revision: Number(row.revision), schemaVersion: Number(row.schema_version),
    meta: metaOut(row.meta_json), blobSha: row.blob_sha, size: Number(row.blob_enc_size),
    leaseEpoch: Number(row.lease_epoch), homeDeviceId: row.home_device_id, homeDeviceName: row.home_device_name,
    homeSince: Number(row.home_since), updatedAt: Number(row.updated_at), createdAt: Number(row.created_at),
    home: row.home_device_id === deviceId,
  };
}
function kidRow(conn: any, accountId: string, lock = false): Promise<any> {
  return conn.query(`SELECT * FROM kids WHERE account_id=?${lock ? ' FOR UPDATE' : ''}`, [accountId]).then((r: any[]) => r[0][0] || null);
}
async function refsOf(kidId: string): Promise<Array<{ bucket: string; key: string }>> {
  const rows: any[] = await query('SELECT blob_bucket, blob_key FROM snapshots WHERE kid_id=? UNION SELECT blob_bucket, blob_key FROM kids WHERE kid_id=?', [kidId, kidId]);
  const seen = new Set<string>();
  const out: Array<{ bucket: string; key: string }> = [];
  for (const r of rows) {
    if (!r.blob_key) continue;
    const sig = `${r.blob_bucket}|${r.blob_key}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push({ bucket: r.blob_bucket || '', key: r.blob_key });
  }
  return out;
}

/** Keep the latest N snapshots plus the latest snapshot of each of the last D days. */
export async function pruneSnapshots(kidId: string): Promise<void> {
  try {
    const snaps: any[] = await query('SELECT id, revision, created_at, blob_bucket, blob_key FROM snapshots WHERE kid_id=? ORDER BY revision DESC', [kidId]);
    const keep = new Set<string>();
    for (const s of snaps.slice(0, MAX_SNAPSHOTS_KEPT)) keep.add(s.id);
    const days = new Map<string, any>();
    const cutoff = Date.now() - DAILY_KEEP_DAYS * 86400_000;
    for (const s of snaps) {
      if (Number(s.created_at) < cutoff) continue;
      const day = new Date(Number(s.created_at)).toISOString().slice(0, 10);
      if (!days.has(day)) days.set(day, s);
    }
    for (const s of days.values()) keep.add(s.id);
    const removed = snaps.filter((s) => !keep.has(s.id));
    for (const s of removed) await execute('DELETE FROM snapshots WHERE id=?', [s.id]);
    // Remove objects no longer referenced by the kid's current blob or remaining snapshots.
    if (removed.length) {
      const refs = new Set((await refsOf(kidId)).map((r) => `${r.bucket}|${r.key}`));
      const drop = removed.filter((s) => s.blob_key && !refs.has(`${s.blob_bucket || ''}|${s.blob_key}`)).map((s) => ({ bucket: s.blob_bucket || '', key: s.blob_key }));
      if (drop.length) await deleteBlobs(kidId, drop);
    }
  } catch { /* pruning is best-effort */ }
}

export async function registerApi(app: FastifyInstance): Promise<void> {
  // ---------------------------------------------------------------- health
  app.get('/v1/health', async () => {
    let db = 'ok';
    try { await pool.query('SELECT 1'); } catch { db = 'error'; }
    const cos = await getCosConfig().catch(() => null);
    let storage = 'unconfigured';
    try { storage = (await currentDriver()).driver; } catch { storage = 'unconfigured'; }
    return { ok: db === 'ok', db, cos: cos ? isCosConfigured(cos) : false, storage, version: '0.1.0' };
  });

  // ---------------------------------------------------------------- auth
  app.get('/v1/auth/params', async (req, reply) => {
    const ip = clientIp(req);
    if (!allowed(`params:${ip}`, 120, 60_000)) return fail(reply, 429, 'rate-limited');
    const username = String((req.query as any)?.username || '').trim().toLowerCase();
    const row: any = USERNAME_RE.test(username) ? await queryOne('SELECT salt_auth, salt_enc FROM accounts WHERE username_lc=?', [username]) : null;
    // Unknown usernames get random placeholder salts so the endpoint cannot enumerate accounts.
    const saltAuth = row ? row.salt_auth : randomBytes(16);
    const saltEnc = row ? row.salt_enc : randomBytes(16);
    return { ok: true, saltAuth: b64(Buffer.from(saltAuth)), saltEnc: b64(Buffer.from(saltEnc)) };
  });

  app.post('/v1/auth/register', async (req, reply) => {
    const ip = clientIp(req);
    if (!allowed(`register:${ip}`, 10, 3600_000)) return fail(reply, 429, 'rate-limited');
    const body = (req.body || {}) as any;
    const username = String(body.username || '').trim();
    if (!USERNAME_RE.test(username)) return fail(reply, 400, 'bad-username');
    const authKey = parseKey(body.authKey, 32);
    const saltAuth = parseKey(body.saltAuth, 16);
    const saltEnc = parseKey(body.saltEnc, 16);
    if (!authKey || !saltAuth || !saltEnc) return fail(reply, 400, 'bad-key-material');
    const reg = await getRegistration();
    if (!reg.open) return fail(reply, 403, 'registration-closed');
    if (reg.code && String(body.code || '') !== reg.code) return fail(reply, 403, 'bad-invite-code');
    const lc = username.toLowerCase();
    const exists = await queryOne('SELECT id FROM accounts WHERE username_lc=?', [lc]);
    if (exists) return fail(reply, 409, 'username-taken');
    const serverSalt = randomBytes(16);
    const verifier = makeVerifier(serverSalt, authKey);
    const now = Date.now();
    try {
      await execute('INSERT INTO accounts (id, username, username_lc, salt_auth, salt_enc, server_salt, verifier, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
        [randomUUID(), username, lc, saltAuth, saltEnc, serverSalt, verifier, now, now]);
    } catch (error: any) {
      if (String(error?.code) === 'ER_DUP_ENTRY') return fail(reply, 409, 'username-taken');
      throw error;
    }
    return { ok: true, username };
  });

  app.post('/v1/auth/login', async (req, reply) => {
    const ip = clientIp(req);
    if (!allowed(`login:${ip}`, 60, 60_000)) return fail(reply, 429, 'rate-limited');
    const body = (req.body || {}) as any;
    const username = String(body.username || '').trim();
    const authKey = parseKey(body.authKey, 32);
    if (!USERNAME_RE.test(username) || !authKey) return fail(reply, 401, 'invalid-credentials');
    const lc = username.toLowerCase();
    if (!allowed(`loginfail:${ip}:${lc}`, 12, 10 * 60_000)) return fail(reply, 429, 'too-many-attempts');
    const acc: any = await queryOne('SELECT * FROM accounts WHERE username_lc=?', [lc]);
    if (!acc) return fail(reply, 401, 'invalid-credentials');
    const expected = makeVerifier(Buffer.from(acc.server_salt), authKey);
    if (!safeEqualHex(expected, String(acc.verifier))) return fail(reply, 401, 'invalid-credentials');
    const { token, expiresAt } = await createSession(acc.id, String(body.deviceId || ''), String(body.deviceName || ''));
    const kid = await kidRow(pool, acc.id, false);
    return { ok: true, token, expiresAt, username: acc.username, accountId: acc.id, kid: kidSummary(kid, String(body.deviceId || '')) };
  });

  app.post('/v1/auth/logout', async (req, reply) => {
    const auth = await userFromRequest(req);
    if (!auth) return fail(reply, 401, 'unauthorized');
    const m = /^Bearer\s+(.+)$/i.exec(String(req.headers?.authorization || ''));
    if (m) await deleteSession(m[1].trim());
    return { ok: true };
  });

  // ---------------------------------------------------------------- kid
  app.get('/v1/kid', async (req, reply) => {
    const auth = await userFromRequest(req);
    if (!auth) return fail(reply, 401, 'unauthorized');
    const kid = await kidRow(pool, auth.accountId, false);
    return { ok: true, kid: kidSummary(kid, auth.deviceId), deviceId: auth.deviceId };
  });

  app.get('/v1/kid/home', async (req, reply) => {
    const auth = await userFromRequest(req);
    if (!auth) return fail(reply, 401, 'unauthorized');
    const kid = await kidRow(pool, auth.accountId, false);
    if (!kid) return { ok: true, hasKid: false, home: false };
    const payload = { ok: true, hasKid: true, home: kid.home_device_id === auth.deviceId, kidId: kid.kid_id, revision: Number(kid.revision), leaseEpoch: Number(kid.lease_epoch) };
    const etag = `"${payload.home ? 1 : 0}-${payload.kidId}-${payload.revision}-${payload.leaseEpoch}"`;
    if (String(req.headers?.['if-none-match'] || '') === etag) return reply.code(304).header('etag', etag).send();
    return reply.header('etag', etag).send(payload);
  });

  app.put('/v1/kid', async (req, reply) => {
    const auth = await userFromRequest(req);
    if (!auth) return fail(reply, 401, 'unauthorized');
    if (!allowed(`put:${auth.accountId}`, 120, 60_000)) return fail(reply, 429, 'rate-limited');
    const body = (req.body || {}) as any;
    const kidId = String(body.kidId || '');
    if (!UUID_RE.test(kidId)) return fail(reply, 400, 'bad-kid-id');
    const baseRevision = Number(body.baseRevision);
    if (!Number.isInteger(baseRevision) || baseRevision < 0) return fail(reply, 400, 'bad-revision');
    const schemaVersion = Number(body.schemaVersion);
    if (!Number.isInteger(schemaVersion) || schemaVersion < 1 || schemaVersion > 1000) return fail(reply, 400, 'bad-schema');
    if (typeof body.blob !== 'string' || body.blob.length > Math.ceil((config.maxBlobBytes * 4) / 3) + 16) return fail(reply, 413, 'blob-too-large');
    let blob: Buffer;
    try { blob = Buffer.from(body.blob, 'base64'); } catch { return fail(reply, 400, 'bad-blob'); }
    if (!blob.length || blob.length > config.maxBlobBytes) return fail(reply, 413, 'blob-too-large');
    const sha = sha256hex(blob);
    if (String(body.blobSha || '').toLowerCase() !== sha) return fail(reply, 400, 'sha-mismatch');
    const meta = cleanMeta(body.meta);
    const now = Date.now();

    try {
      // Fast path for an idempotent retry: same revision already stored.
      const existing0: any = await kidRow(pool, auth.accountId, false);
      if (existing0 && existing0.kid_id === kidId && existing0.revision === baseRevision + 1 && existing0.blob_sha === sha && existing0.home_device_id === auth.deviceId) {
        return { ok: true, revision: Number(existing0.revision), revisionIdempotent: true };
      }
      if (existing0 && existing0.kid_id !== kidId) return fail(reply, 409, 'wrong-kid');
      if (existing0 && existing0.home_device_id !== auth.deviceId) return fail(reply, 403, 'not-home');
      if (existing0 && Number(existing0.revision) !== baseRevision) return fail(reply, 409, 'stale-revision', { revision: Number(existing0.revision) });

      let put: { bucket: string; key: string };
      try { put = await putBlob(kidId, sha, blob); }
      catch (error: any) {
        if (error instanceof StorageUnavailableError) return fail(reply, 503, 'storage-unavailable');
        throw error;
      }

      const out = await withTx(async (conn) => {
        const kid: any = await kidRow(conn, auth.accountId, true);
        if (!kid) {
          if (baseRevision !== 0) throw Object.assign(new Error('stale'), { code: 'stale-revision', rev: 0 });
          const kidRowId = randomUUID();
          await conn.query(
            'INSERT INTO kids (kid_id, account_id, home_device_id, home_device_name, home_since, lease_epoch, revision, schema_version, meta_json, blob_sha, blob_bucket, blob_key, blob_enc_size, updated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [kidId, auth.accountId, auth.deviceId, auth.deviceName, now, 0, 1, schemaVersion, JSON.stringify(meta), sha, put.bucket, put.key, blob.length, now, now],
          );
          await conn.query('INSERT INTO snapshots (id, kid_id, revision, schema_version, meta_json, blob_sha, blob_bucket, blob_key, blob_enc_size, kind, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [kidRowId, kidId, 1, schemaVersion, JSON.stringify(meta), sha, put.bucket, put.key, blob.length, 'periodic', now]);
          return { revision: 1 };
        }
        if (kid.kid_id !== kidId) throw Object.assign(new Error('wrong-kid'), { code: 'wrong-kid' });
        if (kid.home_device_id !== auth.deviceId) throw Object.assign(new Error('not-home'), { code: 'not-home' });
        if (kid.revision === baseRevision + 1 && kid.blob_sha === sha) return { revision: Number(kid.revision), revisionIdempotent: true };
        if (Number(kid.revision) !== baseRevision) throw Object.assign(new Error('stale'), { code: 'stale-revision', rev: Number(kid.revision) });
        const nextRev = baseRevision + 1;
        await conn.query('UPDATE kids SET revision=?, schema_version=?, meta_json=?, blob_sha=?, blob_bucket=?, blob_key=?, blob_enc_size=?, updated_at=? WHERE kid_id=? AND revision=?',
          [nextRev, schemaVersion, JSON.stringify(meta), sha, put.bucket, put.key, blob.length, now, kidId, baseRevision]);
        await conn.query('INSERT INTO snapshots (id, kid_id, revision, schema_version, meta_json, blob_sha, blob_bucket, blob_key, blob_enc_size, kind, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
          [randomUUID(), kidId, nextRev, schemaVersion, JSON.stringify(meta), sha, put.bucket, put.key, blob.length, 'periodic', now]);
        return { revision: nextRev };
      }).catch((error: any) => {
        if (error?.code === 'stale-revision') return { stale: true, revision: error.rev };
        if (error?.code === 'wrong-kid') return { wrongKid: true };
        if (error?.code === 'not-home') return { notHome: true };
        throw error;
      });
      if ((out as any).stale) return fail(reply, 409, 'stale-revision', { revision: (out as any).revision });
      if ((out as any).wrongKid) return fail(reply, 409, 'wrong-kid');
      if ((out as any).notHome) return fail(reply, 403, 'not-home');
      void pruneSnapshots(kidId);
      return { ok: true, revision: (out as any).revision };
    } catch (error: any) {
      if (error?.code === 'ER_DUP_ENTRY') {
        const row: any = await kidRow(pool, auth.accountId, false);
        return fail(reply, 409, 'stale-revision', { revision: row ? Number(row.revision) : 0 });
      }
      throw error;
    }
  });

  app.post('/v1/kid/claim', async (req, reply) => {
    const auth = await userFromRequest(req);
    if (!auth) return fail(reply, 401, 'unauthorized');
    if (!allowed(`claim:${auth.accountId}`, 30, 60_000)) return fail(reply, 429, 'rate-limited');
    const body = (req.body || {}) as any;
    const now = Date.now();
    const result = await withTx(async (conn) => {
      const kid: any = await kidRow(conn, auth.accountId, true);
      if (!kid) return { none: true };
      if (kid.home_device_id === auth.deviceId) return { unchanged: true, kid };
      if (body.confirm !== true) return { needConfirm: true, kid };
      await conn.query('UPDATE kids SET home_device_id=?, home_device_name=?, home_since=?, lease_epoch=lease_epoch+1 WHERE kid_id=?',
        [auth.deviceId, auth.deviceName, now, kid.kid_id]);
      const updated = { ...kid, home_device_id: auth.deviceId, lease_epoch: Number(kid.lease_epoch) + 1 };
      return { claimed: true, kid: updated };
    });
    if ((result as any).none) return fail(reply, 404, 'no-kid');
    if ((result as any).needConfirm) {
      return fail(reply, 409, 'need-confirm', { kid: kidSummary((result as any).kid, auth.deviceId) });
    }
    const kid = (result as any).kid;
    let blob: Buffer;
    try { blob = await getBlob(kid.kid_id, kid.blob_sha, kid.blob_bucket, kid.blob_key); }
    catch (error: any) {
      if (error instanceof StorageUnavailableError) return fail(reply, 503, 'storage-unavailable');
      return fail(reply, 500, 'blob-unavailable');
    }
    return {
      ok: true, claimed: Boolean((result as any).claimed), kidId: kid.kid_id, revision: Number(kid.revision), schemaVersion: Number(kid.schema_version),
      leaseEpoch: Number(kid.lease_epoch), blobSha: kid.blob_sha, meta: metaOut(kid.meta_json), blob: b64(blob),
    };
  });

  app.get('/v1/kid/snapshots', async (req, reply) => {
    const auth = await userFromRequest(req);
    if (!auth) return fail(reply, 401, 'unauthorized');
    const kid = await kidRow(pool, auth.accountId, false);
    if (!kid) return fail(reply, 404, 'no-kid');
    if (kid.home_device_id !== auth.deviceId) return fail(reply, 403, 'not-home');
    const rows: any[] = await query('SELECT revision, schema_version, meta_json, blob_sha, blob_enc_size, kind, created_at FROM snapshots WHERE kid_id=? ORDER BY revision DESC LIMIT 40', [kid.kid_id]);
    return { ok: true, snapshots: rows.map((r) => ({ revision: Number(r.revision), schemaVersion: Number(r.schema_version), meta: metaOut(r.meta_json), blobSha: r.blob_sha, size: Number(r.blob_enc_size), kind: r.kind, createdAt: Number(r.created_at) })) };
  });

  app.get('/v1/kid/snapshots/:rev', async (req, reply) => {
    const auth = await userFromRequest(req);
    if (!auth) return fail(reply, 401, 'unauthorized');
    const kid = await kidRow(pool, auth.accountId, false);
    if (!kid) return fail(reply, 404, 'no-kid');
    if (kid.home_device_id !== auth.deviceId) return fail(reply, 403, 'not-home');
    const rev = Number((req.params as any).rev);
    if (!Number.isInteger(rev) || rev < 1) return fail(reply, 400, 'bad-revision');
    const snap: any = await queryOne('SELECT * FROM snapshots WHERE kid_id=? AND revision=?', [kid.kid_id, rev]);
    if (!snap) return fail(reply, 404, 'snapshot-not-found');
    try {
      const blob = await getBlob(kid.kid_id, snap.blob_sha, snap.blob_bucket, snap.blob_key);
      return { ok: true, revision: rev, schemaVersion: Number(snap.schema_version), meta: metaOut(snap.meta_json), blobSha: snap.blob_sha, blob: b64(blob) };
    } catch (error: any) {
      if (error instanceof StorageUnavailableError) return fail(reply, 503, 'storage-unavailable');
      return fail(reply, 500, 'blob-unavailable');
    }
  });

  app.post('/v1/kid/replace', async (req, reply) => {
    const auth = await userFromRequest(req);
    if (!auth) return fail(reply, 401, 'unauthorized');
    if (!allowed(`replace:${auth.accountId}`, 20, 60_000)) return fail(reply, 429, 'rate-limited');
    const body = (req.body || {}) as any;
    const kidId = String(body.kidId || '');
    if (!UUID_RE.test(kidId)) return fail(reply, 400, 'bad-kid-id');
    const schemaVersion = Number(body.schemaVersion);
    if (!Number.isInteger(schemaVersion) || schemaVersion < 1) return fail(reply, 400, 'bad-schema');
    if (typeof body.blob !== 'string' || body.blob.length > Math.ceil((config.maxBlobBytes * 4) / 3) + 16) return fail(reply, 413, 'blob-too-large');
    let blob: Buffer;
    try { blob = Buffer.from(body.blob, 'base64'); } catch { return fail(reply, 400, 'bad-blob'); }
    if (!blob.length || blob.length > config.maxBlobBytes) return fail(reply, 413, 'blob-too-large');
    const sha = sha256hex(blob);
    if (String(body.blobSha || '').toLowerCase() !== sha) return fail(reply, 400, 'sha-mismatch');
    const meta = cleanMeta(body.meta);
    const now = Date.now();
    let old: any = null;
    let oldRefs: Array<{ bucket: string; key: string }> = [];
    try {
      const out = await withTx(async (conn) => {
        old = await kidRow(conn, auth.accountId, true);
        if (old) {
          const [snapRows] = await conn.query('SELECT blob_bucket, blob_key FROM snapshots WHERE kid_id=?', [old.kid_id]);
          oldRefs = [{ bucket: old.blob_bucket || '', key: old.blob_key || '' }, ...(snapRows as any[]).map((r) => ({ bucket: r.blob_bucket || '', key: r.blob_key || '' }))].filter((r) => r.key);
          await conn.query('DELETE FROM kids WHERE kid_id=?', [old.kid_id]);
        }
        const put = await putBlob(kidId, sha, blob);
        await conn.query(
          'INSERT INTO kids (kid_id, account_id, home_device_id, home_device_name, home_since, lease_epoch, revision, schema_version, meta_json, blob_sha, blob_bucket, blob_key, blob_enc_size, updated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [kidId, auth.accountId, auth.deviceId, auth.deviceName, now, 0, 1, schemaVersion, JSON.stringify(meta), sha, put.bucket, put.key, blob.length, now, now],
        );
        await conn.query('INSERT INTO snapshots (id, kid_id, revision, schema_version, meta_json, blob_sha, blob_bucket, blob_key, blob_enc_size, kind, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
          [randomUUID(), kidId, 1, schemaVersion, JSON.stringify(meta), sha, put.bucket, put.key, blob.length, 'periodic', now]);
        return { revision: 1 };
      });
      if (old && oldRefs.length) {
        // Old kid's objects are no longer referenced; delete them after the commit.
        void deleteBlobs(old.kid_id, oldRefs).catch(() => {});
      }
      return { ok: true, kidId, revision: (out as any).revision };
    } catch (error: any) {
      if (error instanceof StorageUnavailableError) return fail(reply, 503, 'storage-unavailable');
      throw error;
    }
  });

  app.delete('/v1/kid', async (req, reply) => {
    const auth = await userFromRequest(req);
    if (!auth) return fail(reply, 401, 'unauthorized');
    const kid: any = await kidRow(pool, auth.accountId, false);
    if (!kid) return fail(reply, 404, 'no-kid');
    if (kid.home_device_id !== auth.deviceId) return fail(reply, 403, 'not-home');
    const refs = await refsOf(kid.kid_id);
    await execute('DELETE FROM kids WHERE kid_id=?', [kid.kid_id]);
    void deleteBlobs(kid.kid_id, refs).catch(() => {});
    return { ok: true };
  });

  app.delete('/v1/account', async (req, reply) => {
    const auth = await userFromRequest(req);
    if (!auth) return fail(reply, 401, 'unauthorized');
    const body = (req.body || {}) as any;
    if (body.confirm !== true) return fail(reply, 409, 'need-confirm');
    const kid: any = await kidRow(pool, auth.accountId, false);
    const refs = kid ? await refsOf(kid.kid_id) : [];
    const kidId = kid ? kid.kid_id : '';
    await execute('DELETE FROM accounts WHERE id=?', [auth.accountId]);
    if (kid) void deleteBlobs(kidId, refs).catch(() => {});
    return { ok: true };
  });
}
