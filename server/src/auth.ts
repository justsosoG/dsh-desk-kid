import { randomUUID } from 'node:crypto';
import { sha256hex, randomToken } from './crypto.ts';
import { query, queryOne, execute } from './db.ts';
import { config } from './env.ts';

export interface UserAuth { accountId: string; username: string; deviceId: string; deviceName: string; tokenHash: string }
export interface AdminAuth { adminId: string; username: string }

const SESSION_MS = config.sessionDays * 86400_000;

export async function createSession(accountId: string, deviceId: string, deviceName: string): Promise<{ token: string; expiresAt: number }> {
  const token = randomToken();
  const now = Date.now();
  const expiresAt = now + SESSION_MS;
  await execute('INSERT INTO sessions (token_hash, account_id, device_id, device_name, created_at, last_seen_at, expires_at) VALUES (?,?,?,?,?,?,?)',
    [sha256hex(token), accountId, String(deviceId || '').slice(0, 80), String(deviceName || '').slice(0, 128), now, now, expiresAt]);
  return { token, expiresAt };
}

export async function deleteSession(token: string): Promise<void> {
  await execute('DELETE FROM sessions WHERE token_hash=?', [sha256hex(token)]);
}

function bearer(req: any): string {
  const h = req.headers?.authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(String(h).trim());
  return m ? m[1].trim() : '';
}

export async function userFromRequest(req: any): Promise<UserAuth | null> {
  const token = bearer(req);
  if (!token) return null;
  const tokenHash = sha256hex(token);
  const row = await queryOne(
    'SELECT s.account_id, s.device_id, s.device_name, s.expires_at, s.last_seen_at, a.username FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=?',
    [tokenHash],
  );
  if (!row) return null;
  const now = Date.now();
  if (Number(row.expires_at) <= now) {
    await execute('DELETE FROM sessions WHERE token_hash=?', [tokenHash]);
    return null;
  }
  // Sliding expiry, and throttle last_seen updates.
  if (now - Number(row.last_seen_at || 0) > 60_000 || Number(row.expires_at) - now < SESSION_MS - 3600_000) {
    try { await execute('UPDATE sessions SET last_seen_at=?, expires_at=? WHERE token_hash=?', [now, now + SESSION_MS, tokenHash]); } catch { /* ignore */ }
  }
  return { accountId: String(row.account_id), username: String(row.username), deviceId: String(row.device_id || ''), deviceName: String(row.device_name || ''), tokenHash };
}

export function parseCookies(req: any): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = String(req.headers?.cookie || '');
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export const ADMIN_COOKIE = 'dk_admin';

export async function createAdminSession(adminId: string): Promise<{ token: string; expiresAt: number }> {
  const token = randomToken();
  const now = Date.now();
  const expiresAt = now + 12 * 3600_000;
  await execute('INSERT INTO admin_sessions (token_hash, admin_id, created_at, expires_at) VALUES (?,?,?,?)', [sha256hex(token), adminId, now, expiresAt]);
  return { token, expiresAt };
}

export function adminCookieHeader(token: string, maxAgeSec: number): string {
  const p = config.basePath || '';
  return `${ADMIN_COOKIE}=${encodeURIComponent(token)}; Path=${p || '/'}/admin; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${process.env.COOKIE_INSECURE === '1' ? '' : ''}`;
}

export async function adminFromRequest(req: any): Promise<AdminAuth | null> {
  const cookies = parseCookies(req);
  const token = cookies[ADMIN_COOKIE] || '';
  if (!token) return null;
  const row = await queryOne(
    'SELECT s.admin_id, s.expires_at, a.username FROM admin_sessions s JOIN admins a ON a.id=s.admin_id WHERE s.token_hash=?',
    [sha256hex(token)],
  );
  if (!row || Number(row.expires_at) <= Date.now()) return null;
  return { adminId: String(row.admin_id), username: String(row.username) };
}

export async function deleteAdminSession(token: string): Promise<void> {
  await execute('DELETE FROM admin_sessions WHERE token_hash=?', [sha256hex(token)]);
}

export async function audit(adminId: string, action: string, detail: string, ip: string): Promise<void> {
  try {
    await execute('INSERT INTO admin_audit (id, admin_id, action, detail, ip, at) VALUES (?,?,?,?,?,?)',
      [randomUUID(), adminId || '', action.slice(0, 64), String(detail || '').slice(0, 512), String(ip || '').slice(0, 64), Date.now()]);
  } catch { /* audit must not break the action */ }
}

export async function ensureAdmin(): Promise<void> {
  const existing = await queryOne('SELECT id FROM admins LIMIT 1');
  if (existing) return;
  const { hashPassword } = await import('./crypto.ts');
  const username = process.env.ADMIN_USERNAME || 'admin';
  let password = process.env.ADMIN_PASSWORD || '';
  let generated = false;
  if (!password) {
    const { randomBytes } = await import('node:crypto');
    password = randomBytes(12).toString('base64url');
    generated = true;
  }
  await execute('INSERT INTO admins (id, username, password_hash, created_at) VALUES (?,?,?,?)', [randomUUID(), username, hashPassword(password), Date.now()]);
  if (generated) console.log(`[admin] created admin "${username}" with one-time password: ${password} (change it after login)`);
  else console.log(`[admin] created admin "${username}" from env`);
}
