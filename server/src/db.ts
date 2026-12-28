import { createPool, type Pool, type PoolConnection, type RowDataPacket, type ResultSetHeader } from 'mysql2/promise';
import { config } from './env.ts';

export const pool: Pool = createPool({
  host: config.mysql.host,
  port: config.mysql.port,
  database: config.mysql.database,
  user: config.mysql.user,
  password: config.mysql.password,
  waitForConnections: true,
  connectionLimit: config.mysql.connectionLimit,
  queueLimit: 0,
  timezone: 'Z',
  supportBigNumbers: true,
  bigNumberStrings: false,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
  charset: 'utf8mb4',
  // MySQL 8.4 uses caching_sha2_password; with TLS off MySQL needs to hand over its RSA key.
  // The API talks to MySQL over the LAN only, so allowing the retrieval is fine here.
  allowPublicKeyRetrieval: true,
});

export type Row = RowDataPacket & Record<string, any>;

export async function query<T extends Row = Row>(sql: string, params: any[] = []): Promise<T[]> {
  const [rows] = await pool.query<T[]>(sql, params);
  return rows;
}

export async function queryOne<T extends Row = Row>(sql: string, params: any[] = []): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows[0] || null;
}

export async function execute(sql: string, params: any[] = []): Promise<ResultSetHeader> {
  const [res] = await pool.execute<ResultSetHeader>(sql, params);
  return res;
}

export async function withTx<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (error) {
    try { await conn.rollback(); } catch { /* ignore */ }
    throw error;
  } finally {
    conn.release();
  }
}

/** Apply migrations/*.sql in name order; each file's statements are split on ';' at line ends. */
export async function migrate(): Promise<void> {
  await execute(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name VARCHAR(128) PRIMARY KEY, applied_at BIGINT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  const { readdirSync, readFileSync } = await import('node:fs');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
  // Ignore dotfiles (macOS tar leaves ._*.sql AppleDouble twins next to each file).
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql') && !f.startsWith('._') && !f.startsWith('.')).sort();
  for (const file of files) {
    const done = await queryOne('SELECT name FROM schema_migrations WHERE name=?', [file]);
    if (done) continue;
    const sqlText = readFileSync(join(dir, file), 'utf8');
    for (const stmt of sqlText.split(/;\s*(?:\r?\n|$)/).map((s) => s.trim()).filter(Boolean)) {
      // DDL via the text protocol (prepared statements do not cover every DDL form).
      await pool.query(stmt);
    }
    await execute('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)', [file, Date.now()]);
    console.log(`[migrate] applied ${file}`);
  }
}
