import { existsSync, readFileSync } from 'node:fs';

/** Minimal dotenv loader (KEY=VALUE lines). Existing process.env wins. */
export function loadEnvFile(file: string): void {
  try {
    if (!file || !existsSync(file)) return;
    for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const i = line.indexOf('=');
      if (i < 1) continue;
      const k = line.slice(0, i).trim();
      let v = line.slice(i + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (process.env[k] === undefined) process.env[k] = v;
    }
  } catch { /* ignore */ }
}

loadEnvFile(process.env.DESK_KID_ENV_FILE || '/etc/desk-kid-cloud/env');

export const config = {
  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT) || 8787,
  basePath: (process.env.BASE_PATH || '/deskid').replace(/\/+$/, ''),
  publicUrl: (process.env.PUBLIC_URL || '').replace(/\/+$/, ''),
  mysql: {
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT) || 3306,
    database: process.env.MYSQL_DB || 'desk_kid_cloud',
    user: process.env.MYSQL_USER || 'desk_kid',
    password: process.env.MYSQL_PASSWORD || '',
    connectionLimit: Number(process.env.MYSQL_POOL) || 12,
  },
  /** 32-byte hex key used to encrypt COS secrets in the settings table. */
  appSecret: Buffer.from(process.env.APP_SECRET || '', 'hex'),
  /** Optional local blob directory: used only when COS is not configured (dev / testing). */
  storageDir: process.env.STORAGE_DIR || '',
  sessionDays: Number(process.env.SESSION_DAYS) || 30,
  maxBlobBytes: Number(process.env.MAX_BLOB_BYTES) || 512 * 1024,
  logLevel: process.env.LOG_LEVEL || 'info',
};
