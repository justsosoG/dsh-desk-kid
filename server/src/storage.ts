import COS from 'cos-nodejs-sdk-v5';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { config } from './env.ts';
import { getCosConfig, isCosConfigured, type CosConfig } from './settings.ts';

export class StorageUnavailableError extends Error {}

export interface PutResult { bucket: string; key: string }

function makeCos(cfg: CosConfig): any {
  return new COS({ SecretId: cfg.secretId, SecretKey: cfg.secretKey });
}
function callCos(cos: any, method: string, params: Record<string, any>): Promise<any> {
  return new Promise((resolve, reject) => {
    cos[method](params, (err: any, data: any) => (err ? reject(err) : resolve(data)));
  });
}

/** Decide where a new object goes: COS when configured, otherwise the dev local dir. */
export async function currentDriver(): Promise<{ driver: 'cos' | 'local'; cos?: CosConfig }> {
  const cfg = await getCosConfig();
  if (isCosConfigured(cfg)) return { driver: 'cos', cos: cfg };
  if (config.storageDir) return { driver: 'local' };
  throw new StorageUnavailableError('COS 尚未配置');
}

export async function putBlob(kidId: string, sha: string, body: Buffer): Promise<PutResult> {
  const where = await currentDriver();
  if (where.driver === 'local') {
    const dir = join(config.storageDir, 'kids', kidId);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${sha}.bin`), body);
    return { bucket: '', key: `kids/${kidId}/${sha}.bin` };
  }
  const cfg = where.cos!;
  const prefix = cfg.prefix ? `${cfg.prefix.replace(/\/+$/, '')}/` : '';
  const key = `${prefix}kids/${kidId}/${sha}.bin`;
  const cos = makeCos(cfg);
  await callCos(cos, 'putObject', { Bucket: cfg.bucket, Region: cfg.region, Key: key, Body: body, ContentType: 'application/octet-stream' });
  return { bucket: cfg.bucket, key };
}

export async function getBlob(kidId: string, sha: string, bucket: string, key: string): Promise<Buffer> {
  if (!bucket) {
    if (!config.storageDir) throw new StorageUnavailableError('缺少本地存储目录');
    const file = join(config.storageDir, 'kids', kidId, `${sha}.bin`);
    if (!existsSync(file)) throw new Error('blob not found');
    return readFileSync(file);
  }
  const cfg = await getCosConfig();
  if (!cfg.region || !cfg.secretId || !cfg.secretKey) throw new StorageUnavailableError('COS 尚未配置');
  const cos = makeCos(cfg);
  const objKey = key || `kids/${kidId}/${sha}.bin`;
  const res = await callCos(cos, 'getObject', { Bucket: bucket, Region: cfg.region, Key: objKey });
  const body = res && res.Body;
  return Buffer.isBuffer(body) ? body : Buffer.from(body || '');
}

export async function deleteBlobs(kidId: string, items: Array<{ bucket: string; key: string }>): Promise<void> {
  if (!items.length) return;
  const local = items.filter((i) => !i.bucket);
  if (local.length) {
    for (const it of local) {
      try { rmSync(join(config.storageDir, 'kids', kidId), { recursive: true, force: true }); break; } catch { /* ignore */ }
    }
  }
  const remote = items.filter((i) => i.bucket);
  if (!remote.length) return;
  const cfg = await getCosConfig();
  if (!cfg.region || !cfg.secretId || !cfg.secretKey) return;
  const cos = makeCos(cfg);
  // Group by bucket (normally one) and delete one by one (few objects per kid).
  for (const it of remote) {
    try { await callCos(cos, 'deleteObject', { Bucket: it.bucket, Region: cfg.region, Key: it.key }); } catch { /* best effort */ }
  }
}

/** Test a COS config: write + read + delete a tiny probe object. Returns null on success or an error message. */
export async function testCosConfig(cfg: CosConfig): Promise<string | null> {
  if (!isCosConfigured(cfg)) return '请填写 region、bucket、SecretId、SecretKey';
  const cos = makeCos(cfg);
  const prefix = cfg.prefix ? `${cfg.prefix.replace(/\/+$/, '')}/` : '';
  const key = `${prefix}_healthcheck/${randomBytes(8).toString('hex')}.txt`;
  const body = Buffer.from('desk-kid-cloud healthcheck', 'utf8');
  try {
    await callCos(cos, 'putObject', { Bucket: cfg.bucket, Region: cfg.region, Key: key, Body: body, ContentType: 'text/plain' });
    const got = await callCos(cos, 'getObject', { Bucket: cfg.bucket, Region: cfg.region, Key: key });
    const back = Buffer.isBuffer(got.Body) ? got.Body : Buffer.from(got.Body || '');
    if (!back.equals(body)) return '读写校验不一致';
    await callCos(cos, 'deleteObject', { Bucket: cfg.bucket, Region: cfg.region, Key: key });
    return null;
  } catch (error: any) {
    return String(error?.message || error?.code || error).slice(0, 300);
  }
}
