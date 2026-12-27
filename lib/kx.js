/** X25519 key exchange for pairing-free LAN trust (TOFU by instance id). */

import { createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync } from 'node:crypto';

/** Generate an X25519 key pair as base64 DER (PKCS8 private / SPKI public). */
export function generateKxKeys() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return {
    kxPub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    kxPriv: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  };
}

/**
 * Derive the pairwise HMAC key from our X25519 private key and the peer's
 * X25519 public key. Both sides compute the same key with HKDF-SHA256.
 */
export function derivePeerKey(myPrivateB64, peerPublicB64) {
  if (typeof myPrivateB64 !== 'string' || typeof peerPublicB64 !== 'string') throw new Error('bad key material');
  const privateKey = createPrivateKey({ key: Buffer.from(myPrivateB64, 'base64'), format: 'der', type: 'pkcs8' });
  const publicKey = createPublicKey({ key: Buffer.from(peerPublicB64, 'base64'), format: 'der', type: 'spki' });
  const shared = diffieHellman({ privateKey, publicKey });
  const okm = hkdfSync('sha256', shared, Buffer.from('dsh-pet-roam-peer-v2'), Buffer.from('lan-peer-hmac'), 32);
  return Buffer.from(okm).toString('base64url');
}
