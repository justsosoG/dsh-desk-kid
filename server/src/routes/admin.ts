import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { config } from '../env.ts';
import { query, queryOne, execute, pool } from '../db.ts';
import { hashPassword, verifyPassword } from '../crypto.ts';
import { audit, adminFromRequest, createAdminSession, deleteAdminSession, ADMIN_COOKIE, parseCookies } from '../auth.ts';
import { allowed } from '../ratelimit.ts';
import { getCosConfig, isCosConfigured, setSetting, deleteSetting, getAllSettings, getRegistration, invalidateSettings, type CosConfig } from '../settings.ts';
import { testCosConfig, currentDriver } from '../storage.ts';
import { loginPage, dashboardPage, settingsPage, type DashboardData, type SettingsData } from '../admin/views.ts';

const B = config.basePath;
const redirect = (reply: any, to: string) => reply.code(302).header('location', to).send('');
/** Server-rendered HTML (Fastify would otherwise send strings as text/plain). */
const html = (reply: any, body: string, code = 200) => reply.code(code).type('text/html; charset=utf-8').header('cache-control', 'no-store').send(body);
function ipOf(req: any): string {
  return String(req.headers?.['x-forwarded-for'] || req.headers?.['x-real-ip'] || req.ip || 'unknown').split(',')[0].trim().slice(0, 64);
}
function sameOrigin(req: any): boolean {
  const origin = String(req.headers?.origin || '');
  if (!origin) return true;
  try {
    const h = new URL(origin).host;
    const allow = new Set([String(req.headers?.host || '')]);
    if (config.publicUrl) { try { allow.add(new URL(config.publicUrl).host); } catch { /* ignore */ } }
    return allow.has(h);
  } catch { return false; }
}

const DAY_MS = 86_400_000;
const ADMIN_TZ = 'Asia/Shanghai';
/** yyyy-mm-dd for a timestamp in Beijing time (used to bucket the 7-day trend). */
function shanghaiDayKey(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ADMIN_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}
function metaObject(v: any): any {
  if (v && typeof v === 'object') return v;
  try { return JSON.parse(String(v || '{}')) || {}; } catch { return {}; }
}
/** 7 calendar days ending today (Asia/Shanghai), oldest first; also the window start timestamp. */
function trendWindow(now: number): { days: Array<{ key: string; label: string; accounts: number; snapshots: number }>; since: number } {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const key = shanghaiDayKey(now - i * DAY_MS);
    const [, month, day] = key.split('-');
    days.push({ key, label: `${Number(month)}/${Number(day)}`, accounts: 0, snapshots: 0 });
  }
  return { days, since: Date.parse(`${days[0].key}T00:00:00+08:00`) };
}

/** Data overview page (read-only): KPIs, 7-day trend, kid archives, recent accounts/snapshots and admin audit. */
async function buildDashboard(opts: { adminUsername: string }): Promise<string> {
  const now = Date.now();
  const { days, since } = trendWindow(now);
  const [totals, accountEvents, snapshotEvents, recentAccounts, kidRows, recentSnapshots, auditRows, cos] = await Promise.all([
    queryOne(`SELECT
      (SELECT COUNT(*) FROM accounts) AS accounts,
      (SELECT COUNT(*) FROM kids) AS kids,
      (SELECT COALESCE(SUM(blob_enc_size),0) FROM kids) AS current_bytes,
      (SELECT COALESCE(SUM(blob_enc_size),0) FROM snapshots) AS snapshot_bytes,
      (SELECT COUNT(*) FROM snapshots) AS snapshot_count,
      (SELECT COUNT(*) FROM sessions WHERE expires_at > ?) AS active_sessions,
      (SELECT COUNT(*) FROM kids WHERE created_at >= ?) AS new_kids`, [now, since]),
    query('SELECT created_at FROM accounts WHERE created_at >= ?', [since]),
    query('SELECT created_at FROM snapshots WHERE created_at >= ?', [since]),
    query(`SELECT a.username, a.created_at, k.kid_id, k.meta_json, k.blob_enc_size, k.revision,
      (SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.account_id = a.id) AS last_seen_at
      FROM accounts a LEFT JOIN kids k ON k.account_id = a.id ORDER BY a.created_at DESC LIMIT 10`),
    query(`SELECT k.kid_id, k.revision, k.meta_json, k.blob_enc_size, k.blob_bucket, k.home_device_name, k.created_at, k.updated_at, a.username,
      (SELECT COUNT(*) FROM snapshots s WHERE s.kid_id = k.kid_id) AS snapshot_count,
      (SELECT COALESCE(SUM(s.blob_enc_size),0) FROM snapshots s WHERE s.kid_id = k.kid_id) AS snapshot_bytes
      FROM kids k JOIN accounts a ON a.id = k.account_id ORDER BY k.updated_at DESC LIMIT 20`),
    query(`SELECT s.revision, s.kind, s.blob_enc_size, s.created_at, k.meta_json, a.username
      FROM snapshots s JOIN kids k ON k.kid_id = s.kid_id JOIN accounts a ON a.id = k.account_id ORDER BY s.created_at DESC LIMIT 10`),
    query(`SELECT al.action, al.detail, al.ip, al.at, ad.username AS admin_username
      FROM admin_audit al LEFT JOIN admins ad ON ad.id = al.admin_id ORDER BY al.at DESC LIMIT 10`),
    getCosConfig(),
  ]);
  const byDay = new Map(days.map((d) => [d.key, d]));
  for (const row of accountEvents as any[]) {
    const day = byDay.get(shanghaiDayKey(Number(row.created_at)));
    if (day) day.accounts += 1;
  }
  for (const row of snapshotEvents as any[]) {
    const day = byDay.get(shanghaiDayKey(Number(row.created_at)));
    if (day) day.snapshots += 1;
  }
  const currentBytes = Number(totals?.current_bytes || 0);
  const snapshotBytes = Number(totals?.snapshot_bytes || 0);
  const cosConfigured = isCosConfigured(cos);
  let driver = 'unconfigured';
  try { driver = (await currentDriver()).driver; } catch { driver = 'unconfigured'; }
  let db = 'ok';
  try { await pool.query('SELECT 1'); } catch { db = 'error'; }
  const data: DashboardData = {
    basePath: B, adminUsername: opts.adminUsername, generatedAt: now,
    stats: {
      accounts: Number(totals?.accounts || 0), kids: Number(totals?.kids || 0), currentBytes, snapshotBytes,
      totalBytes: currentBytes + snapshotBytes, snapshotCount: Number(totals?.snapshot_count || 0),
      activeSessions: Number(totals?.active_sessions || 0), newAccounts7d: (accountEvents as any[]).length,
      newKids7d: Number(totals?.new_kids || 0),
    },
    trend: days,
    recentAccounts: (recentAccounts as any[]).map((r) => {
      const meta = metaObject(r.meta_json);
      return { username: r.username, created_at: Number(r.created_at), hasKid: Boolean(r.kid_id), kidName: meta.kidName || '', kidBytes: Number(r.blob_enc_size || 0), revision: Number(r.revision || 0), lastSeenAt: Number(r.last_seen_at || 0) };
    }),
    kidRows: (kidRows as any[]).map((r) => {
      const meta = metaObject(r.meta_json);
      return { kidId: r.kid_id, username: r.username, kidName: meta.kidName || '—', revision: Number(r.revision || 0), currentBytes: Number(r.blob_enc_size || 0), snapshotCount: Number(r.snapshot_count || 0), snapshotBytes: Number(r.snapshot_bytes || 0), homeDeviceName: r.home_device_name || '', storage: r.blob_bucket ? 'COS' : '本地', createdAt: Number(r.created_at || 0), updatedAt: Number(r.updated_at || 0) };
    }),
    recentSnapshots: (recentSnapshots as any[]).map((r) => {
      const meta = metaObject(r.meta_json);
      return { username: r.username, kidName: meta.kidName || '—', revision: Number(r.revision || 0), kind: String(r.kind || ''), bytes: Number(r.blob_enc_size || 0), createdAt: Number(r.created_at || 0) };
    }),
    audit: (auditRows as any[]).map((r) => ({ adminUsername: r.admin_username || '', action: r.action || '', detail: r.detail || '', ip: r.ip || '', at: Number(r.at || 0) })),
    storage: { db, driver, cosConfigured, bucket: cosConfigured ? cos.bucket : '', prefix: cosConfigured ? cos.prefix : '' },
  };
  return dashboardPage(data);
}

/** Settings page: COS configuration, registration switch/invite code and admin password. */
async function buildSettings(opts: { adminUsername: string; notice?: string; error?: string; cosTest?: string }): Promise<string> {
  const cos = await getCosConfig();
  const reg = await getRegistration();
  const data: SettingsData = {
    basePath: B, adminUsername: opts.adminUsername,
    cos: {
      region: cos.region, bucket: cos.bucket, secretId: cos.secretId, prefix: cos.prefix,
      secretKeySet: Boolean(cos.secretKey), secretKeyTail: cos.secretKey ? cos.secretKey.slice(-4) : '',
      configured: isCosConfigured(cos),
    },
    registration: reg,
    notice: opts.notice, error: opts.error, cosTest: opts.cosTest,
  };
  return settingsPage(data);
}

export async function registerAdmin(app: FastifyInstance): Promise<void> {
  app.get('/admin', async (req, reply) => {
    const admin = await adminFromRequest(req);
    if (!admin) return html(reply, loginPage(B));
    return html(reply, await buildDashboard({ adminUsername: admin.username }));
  });

  app.get('/admin/settings', async (req, reply) => {
    const admin = await adminFromRequest(req);
    if (!admin) return html(reply, loginPage(B));
    const q = (req.query || {}) as any;
    return html(reply, await buildSettings({ adminUsername: admin.username, notice: typeof q.notice === 'string' ? q.notice.slice(0, 60) : '' }));
  });

  app.post('/admin/login', async (req, reply) => {
    const ip = ipOf(req);
    if (!allowed(`adminlogin:${ip}`, 30, 10 * 60_000)) return html(reply, loginPage(B, '尝试次数过多，请稍后再试'), 429);
    if (!sameOrigin(req)) return html(reply, loginPage(B, '来源不被允许'), 403);
    const body = (req.body || {}) as any;
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const row: any = await queryOne('SELECT id, username, password_hash FROM admins WHERE username=?', [username]);
    if (!row || !verifyPassword(password, row.password_hash)) {
      await audit('', 'admin.login.fail', `user=${username}`, ip);
      return html(reply, loginPage(B, '用户名或密码不对'), 401);
    }
    const { token, expiresAt } = await createAdminSession(row.id);
    await audit(row.id, 'admin.login', '', ip);
    return reply.code(302)
      .header('set-cookie', `${ADMIN_COOKIE}=${encodeURIComponent(token)}; Path=${B || '/'}/admin; HttpOnly; SameSite=Lax; Max-Age=${Math.floor((expiresAt - Date.now()) / 1000)}`)
      .header('location', `${B}/admin`).send('');
  });

  app.post('/admin/logout', async (req, reply) => {
    if (!sameOrigin(req)) return reply.code(403).send('forbidden');
    const token = parseCookies(req)[ADMIN_COOKIE] || '';
    if (token) await deleteAdminSession(token);
    return reply.code(302).header('set-cookie', `${ADMIN_COOKIE}=; Path=${B || '/'}/admin; HttpOnly; SameSite=Lax; Max-Age=0`).header('location', `${B}/admin`).send('');
  });

  app.post('/admin/cos/save', async (req, reply) => {
    const admin = await adminFromRequest(req);
    if (!admin) return redirect(reply, `${B}/admin`);
    if (!sameOrigin(req)) return reply.code(403).send('forbidden');
    const body = (req.body || {}) as any;
    const region = String(body.region || '').trim().slice(0, 64);
    const bucket = String(body.bucket || '').trim().slice(0, 128);
    const secretId = String(body.secret_id || '').trim().slice(0, 128);
    const secretKey = String(body.secret_key || '').trim();
    const prefix = String(body.prefix || '').trim().replace(/^\/+|\/+$/g, '').slice(0, 120);
    if (!region || !bucket || !secretId) return redirect(reply, `${B}/admin/settings?notice=cos-invalid`);
    await setSetting('cos.region', region, { updatedBy: admin.adminId });
    await setSetting('cos.bucket', bucket, { updatedBy: admin.adminId });
    await setSetting('cos.secret_id', secretId, { updatedBy: admin.adminId });
    await setSetting('cos.prefix', prefix, { updatedBy: admin.adminId });
    if (secretKey) await setSetting('cos.secret_key', secretKey, { secret: true, updatedBy: admin.adminId });
    invalidateSettings();
    await audit(admin.adminId, 'admin.cos.save', `bucket=${bucket} region=${region} keyUpdated=${secretKey ? 'yes' : 'no'}`, ipOf(req));
    return redirect(reply, `${B}/admin/settings?notice=cos-saved`);
  });

  app.post('/admin/cos/test', async (req, reply) => {
    const admin = await adminFromRequest(req);
    if (!admin) return redirect(reply, `${B}/admin`);
    if (!sameOrigin(req)) return reply.code(403).send('forbidden');
    const body = (req.body || {}) as any;
    const stored = await getCosConfig();
    const cfg: CosConfig = {
      region: String(body.region || '').trim() || stored.region,
      bucket: String(body.bucket || '').trim() || stored.bucket,
      secretId: String(body.secret_id || '').trim() || stored.secretId,
      secretKey: String(body.secret_key || '').trim() || stored.secretKey,
      prefix: String(body.prefix || '').trim().replace(/^\/+|\/+$/g, ''),
    };
    const err = await testCosConfig(cfg);
    await audit(admin.adminId, 'admin.cos.test', err ? `failed: ${err}` : 'ok', ipOf(req));
    return html(reply, await buildSettings({ adminUsername: admin.username, cosTest: err ? err : 'OK' }));
  });

  app.post('/admin/registration', async (req, reply) => {
    const admin = await adminFromRequest(req);
    if (!admin) return redirect(reply, `${B}/admin`);
    if (!sameOrigin(req)) return reply.code(403).send('forbidden');
    const body = (req.body || {}) as any;
    const open = body.open === '1' || body.open === 'on' || body.open === 'true';
    const code = String(body.code || '').trim().slice(0, 64);
    await setSetting('registration.open', open ? 'true' : 'false', { updatedBy: admin.adminId });
    if (code) await setSetting('registration.code', code, { updatedBy: admin.adminId });
    else await deleteSetting('registration.code');
    invalidateSettings();
    await audit(admin.adminId, 'admin.registration.save', `open=${open} code=${code ? 'set' : 'none'}`, ipOf(req));
    return redirect(reply, `${B}/admin/settings?notice=registration-saved`);
  });

  app.post('/admin/password', async (req, reply) => {
    const admin = await adminFromRequest(req);
    if (!admin) return redirect(reply, `${B}/admin`);
    if (!sameOrigin(req)) return reply.code(403).send('forbidden');
    const body = (req.body || {}) as any;
    const current = String(body.current || '');
    const next = String(body.next || '');
    const confirm = String(body.confirm || '');
    const row: any = await queryOne('SELECT id, password_hash FROM admins WHERE id=?', [admin.adminId]);
    if (!row || !verifyPassword(current, row.password_hash)) return html(reply, await buildSettings({ adminUsername: admin.username, error: '当前密码不对' }), 400);
    if (next.length < 8) return html(reply, await buildSettings({ adminUsername: admin.username, error: '新密码至少 8 位' }), 400);
    if (next !== confirm) return html(reply, await buildSettings({ adminUsername: admin.username, error: '两次输入的新密码不一致' }), 400);
    await execute('UPDATE admins SET password_hash=? WHERE id=?', [hashPassword(next), admin.adminId]);
    await execute('DELETE FROM admin_sessions WHERE admin_id=?', [admin.adminId]);
    await audit(admin.adminId, 'admin.password.change', '', ipOf(req));
    return reply.code(302).header('set-cookie', `${ADMIN_COOKIE}=; Path=${B || '/'}/admin; HttpOnly; SameSite=Lax; Max-Age=0`).header('location', `${B}/admin/settings?notice=password-changed`).send('');
  });
}
