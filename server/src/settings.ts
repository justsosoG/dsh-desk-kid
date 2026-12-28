import { config } from './env.ts';
import { query, execute, type Row } from './db.ts';
import { decryptSecret, encryptSecret, isEncryptedValue } from './crypto.ts';

export interface SettingsRow { k: string; v: string; is_secret: number; updated_at: number; updated_by: string }
let cache: { at: number; rows: SettingsRow[] } | null = null;
const CACHE_MS = 15_000;

export async function getAllSettings(force = false): Promise<SettingsRow[]> {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.rows;
  const rows = await query<Row>('SELECT k, v, is_secret, updated_at, updated_by FROM settings') as unknown as SettingsRow[];
  cache = { at: Date.now(), rows };
  return rows;
}

export function invalidateSettings(): void { cache = null; }

export async function getSetting(key: string): Promise<string | null> {
  const row = (await getAllSettings()).find((r) => r.k === key);
  return row ? row.v : null;
}

export async function getBool(key: string, fallback: boolean): Promise<boolean> {
  const v = await getSetting(key);
  if (v === null) return fallback;
  return v === 'true' || v === '1';
}

/** Write a setting; secret values are encrypted with APP_SECRET before hitting the DB. */
export async function setSetting(key: string, value: string, opts: { secret?: boolean; updatedBy?: string } = {}): Promise<void> {
  const secret = opts.secret === true;
  const stored = secret ? encryptSecret(String(value), config.appSecret) : String(value);
  await execute(
    'INSERT INTO settings (k, v, is_secret, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE v=VALUES(v), is_secret=VALUES(is_secret), updated_at=VALUES(updated_at), updated_by=VALUES(updated_by)',
    [key, stored, secret ? 1 : 0, Date.now(), opts.updatedBy || ''],
  );
  invalidateSettings();
}

export async function deleteSetting(key: string): Promise<void> {
  await execute('DELETE FROM settings WHERE k=?', [key]);
  invalidateSettings();
}

/** Read a secret setting, decrypting if it was stored encrypted. */
export async function getSecretValue(key: string): Promise<string | null> {
  const v = await getSetting(key);
  if (v === null) return null;
  if (isEncryptedValue(v)) {
    try { return decryptSecret(v, config.appSecret); } catch { return null; }
  }
  return v;
}

export interface CosConfig {
  region: string; bucket: string; secretId: string; secretKey: string; prefix: string;
}

export async function getCosConfig(): Promise<CosConfig> {
  const rows = await getAllSettings();
  const get = (k: string) => rows.find((r) => r.k === k)?.v || '';
  const dec = (k: string) => {
    const v = get(k);
    if (!v) return '';
    if (isEncryptedValue(v)) { try { return decryptSecret(v, config.appSecret); } catch { return ''; } }
    return v;
  };
  return {
    region: get('cos.region'),
    bucket: get('cos.bucket'),
    secretId: get('cos.secret_id'),
    secretKey: dec('cos.secret_key'),
    prefix: get('cos.prefix'),
  };
}

export function isCosConfigured(cfg: CosConfig): boolean {
  return Boolean(cfg.region && cfg.bucket && cfg.secretId && cfg.secretKey);
}

export async function getRegistration(): Promise<{ open: boolean; code: string }> {
  const rows = await getAllSettings();
  const get = (k: string) => rows.find((r) => r.k === k)?.v;
  return { open: get('registration.open') !== 'false', code: get('registration.code') || '' };
}
