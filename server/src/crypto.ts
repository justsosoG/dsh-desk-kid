import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const sha256hex = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');
export const b64 = (buf: Buffer): string => buf.toString('base64');
export const fromB64 = (s: string): Buffer => Buffer.from(String(s), 'base64');

export function safeEqualHex(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (!/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b)) return false;
  const ab = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  if (!ab.length || ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** verifier = HMAC-SHA256(server_salt, authKey) — fast on the server; slow KDF happens on the client. */
export function makeVerifier(serverSalt: Buffer, authKey: Buffer): string {
  return createHmac('sha256', serverSalt).update(authKey).digest('hex');
}

const SETTINGS_AAD = Buffer.from('dk-settings:v1');

/** Encrypt a settings secret with APP_SECRET (AES-256-GCM). Output: v1:<iv>:<tag>:<ct> (base64). */
export function encryptSecret(plain: string, appSecret: Buffer): string {
  if (appSecret.length !== 32) throw new Error('APP_SECRET must be 32 bytes (hex)');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', appSecret, iv);
  cipher.setAAD(SETTINGS_AAD);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1:${b64(iv)}:${b64(cipher.getAuthTag())}:${b64(ct)}`;
}

export function decryptSecret(value: string, appSecret: Buffer): string {
  const parts = String(value).split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('bad secret format');
  if (appSecret.length !== 32) throw new Error('APP_SECRET must be 32 bytes (hex)');
  const iv = fromB64(parts[1]);
  const tag = fromB64(parts[2]);
  const ct = fromB64(parts[3]);
  const decipher = createDecipheriv('aes-256-gcm', appSecret, iv);
  decipher.setAAD(SETTINGS_AAD);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

export function isEncryptedValue(value: string): boolean {
  return typeof value === 'string' && value.startsWith('v1:') && value.split(':').length === 4;
}

/** Admin password hash: scrypt$<salt b64>$<hash b64>. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${b64(salt)}$${b64(hash)}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, saltB64, hashB64] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const salt = fromB64(saltB64);
    const expect = fromB64(hashB64);
    const got = scryptSync(String(password), salt, expect.length, { N: 16384, r: 8, p: 1 });
    return got.length === expect.length && timingSafeEqual(got, expect);
  } catch {
    return false;
  }
}

export const randomToken = (): string => randomBytes(32).toString('base64url');
