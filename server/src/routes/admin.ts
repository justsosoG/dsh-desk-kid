import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { config } from '../env.ts';
import { query, queryOne, execute, pool } from '../db.ts';
import { hashPassword, verifyPassword } from '../crypto.ts';
import { audit, adminFromRequest, createAdminSession, deleteAdminSession, ADMIN_COOKIE, parseCookies } from '../auth.ts';
import { allowed } from '../ratelimit.ts';
import { getCosConfig, isCosConfigured, setSetting, deleteSetting, getAllSettings, getRegistration, invalidateSettings, type CosConfig } from '../settings.ts';
import { testCosConfig, currentDriver } from '../storage.ts';
import { esc, loginPage, dashboardPage, type DashboardData } from '../admin/views.ts';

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

async function buildDashboard(opts: { notice?: string; error?: string; cosTest?: string; adminUsername: string }): Promise<string> {
  const now = Date.now();
  const [accCount, kidCount, curSum, snapSum]: any[] = await Promise.all([
    queryOne('SELECT COUNT(*) c FROM accounts'),
    queryOne('SELECT COUNT(*) c FROM kids'),
    queryOne('SELECT COALESCE(SUM(blob_enc_size),0) s FROM kids'),
    queryOne('SELECT COALESCE(SUM(blob_enc_size),0) s FROM snapshots'),
  ]);
  const recent: any[] = await query('SELECT a.username, a.created_at, k.kid_id, k.meta_json FROM accounts a LEFT JOIN kids k ON k.account_id=a.id ORDER BY a.created_at DESC LIMIT 5');
  const cos = await getCosConfig();
  let storage = 'unconfigured';
  try { storage = (await currentDriver()).driver; } catch { storage = 'unconfigured'; }
  let db = 'ok';
  try { await pool.query('SELECT 1'); } catch { db = 'error'; }
  const reg = await getRegistration();
  const data: DashboardData = {
    basePath: B, adminUsername: opts.adminUsername,
    stats: {
      accounts: Number(accCount?.c || 0), kids: Number(kidCount?.c || 0), currentBytes: Number(curSum?.s || 0), snapshotBytes: Number(snapSum?.s || 0),
      recent: recent.map((r) => ({ username: r.username, created_at: Number(r.created_at), hasKid: r.kid_id ? 1 : 0, kidName: (() => { try { return (typeof r.meta_json === 'string' ? JSON.parse(r.meta_json) : r.meta_json)?.kidName || ''; } catch { return ''; } })() })),
    },
    cos: {
      region: cos.region, bucket: cos.bucket, secretId: cos.secretId, prefix: cos.prefix,
      secretKeySet: Boolean(cos.secretKey), secretKeyTail: cos.secretKey ? cos.secretKey.slice(-4) : '',
      configured: isCosConfigured(cos),
    },
    registration: reg,
    health: { db, storage },
    notice: opts.notice, error: opts.error, cosTest: opts.cosTest,
  };
  return dashboardPage(data);
}

export async function registerAdmin(app: FastifyInstance): Promise<void> {
  app.get('/admin', async (req, reply) => {
    const admin = await adminFromRequest(req);
    if (!admin) return html(reply, loginPage(B));
    const q = (req.query || {}) as any;
    return html(reply, await buildDashboard({ adminUsername: admin.username, notice: typeof q.notice === 'string' ? q.notice.slice(0, 60) : '' }));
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
    if (!region || !bucket || !secretId) return redirect(reply, `${B}/admin?notice=cos-invalid`);
    await setSetting('cos.region', region, { updatedBy: admin.adminId });
    await setSetting('cos.bucket', bucket, { updatedBy: admin.adminId });
    await setSetting('cos.secret_id', secretId, { updatedBy: admin.adminId });
    await setSetting('cos.prefix', prefix, { updatedBy: admin.adminId });
    if (secretKey) await setSetting('cos.secret_key', secretKey, { secret: true, updatedBy: admin.adminId });
    invalidateSettings();
    await audit(admin.adminId, 'admin.cos.save', `bucket=${bucket} region=${region} keyUpdated=${secretKey ? 'yes' : 'no'}`, ipOf(req));
    return redirect(reply, `${B}/admin?notice=cos-saved`);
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
    return html(reply, await buildDashboard({ adminUsername: admin.username, cosTest: err ? err : 'OK' }));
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
    return redirect(reply, `${B}/admin?notice=registration-saved`);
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
    if (!row || !verifyPassword(current, row.password_hash)) return html(reply, await buildDashboard({ adminUsername: admin.username, error: '当前密码不对' }), 400);
    if (next.length < 8) return html(reply, await buildDashboard({ adminUsername: admin.username, error: '新密码至少 8 位' }), 400);
    if (next !== confirm) return html(reply, await buildDashboard({ adminUsername: admin.username, error: '两次输入的新密码不一致' }), 400);
    await execute('UPDATE admins SET password_hash=? WHERE id=?', [hashPassword(next), admin.adminId]);
    await execute('DELETE FROM admin_sessions WHERE admin_id=?', [admin.adminId]);
    await audit(admin.adminId, 'admin.password.change', '', ipOf(req));
    return reply.code(302).header('set-cookie', `${ADMIN_COOKIE}=; Path=${B || '/'}/admin; HttpOnly; SameSite=Lax; Max-Age=0`).header('location', `${B}/admin?notice=password-changed`).send('');
  });
}
