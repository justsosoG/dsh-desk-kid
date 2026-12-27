/** HMAC signing and replay protection for roam messages. */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const PROTOCOL_VERSION = 1;
export const MAX_CLOCK_SKEW_MS = 30000;

export function signPayload(payload, key) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return createHmac('sha256', key).update(body).digest('hex');
}

/** Sign a message in place; excludes the `sig` field itself. */
export function signMessage(message, key) {
  const { sig, ...rest } = message;
  return { ...rest, sig: signPayload(rest, key) };
}

/** Verify signature, timestamp freshness and nonce uniqueness. */
export function verifyMessage(message, key, seenNonces = new Set(), now = Date.now()) {
  if (!message || typeof message !== 'object') return { ok: false, reason: 'bad-message' };
  if (message.v !== PROTOCOL_VERSION) return { ok: false, reason: 'version-mismatch' };
  if (typeof message.sig !== 'string' || !/^[0-9a-f]{64}$/.test(message.sig)) {
    return { ok: false, reason: 'bad-signature' };
  }
  if (typeof message.ts !== 'number' || Math.abs(now - message.ts) > MAX_CLOCK_SKEW_MS) {
    return { ok: false, reason: 'stale-message' };
  }
  if (typeof message.nonce !== 'string' || message.nonce.length < 8) {
    return { ok: false, reason: 'bad-nonce' };
  }
  if (seenNonces.has(message.nonce)) return { ok: false, reason: 'replay' };
  const { sig, ...rest } = message;
  const expected = Buffer.from(signPayload(rest, key), 'hex');
  const actual = Buffer.from(sig, 'hex');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false, reason: 'bad-signature' };
  }
  seenNonces.add(message.nonce);
  // Keep the nonce set bounded.
  if (seenNonces.size > 4096) {
    for (const old of [...seenNonces].slice(0, 1024)) seenNonces.delete(old);
  }
  return { ok: true };
}

export function randomNonce() {
  return randomBytes(12).toString('hex');
}

export function randomKey() {
  return randomBytes(24).toString('base64url');
}

export function randomPairCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}
