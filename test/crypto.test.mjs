import assert from 'node:assert/strict';
import test from 'node:test';
import { signMessage, verifyMessage, randomKey, randomNonce, PROTOCOL_VERSION } from '../lib/crypto.js';

const key = randomKey();

function message(overrides = {}) {
  return {
    v: PROTOCOL_VERSION,
    t: 'hello',
    instanceId: 'node-a',
    ts: Date.now(),
    nonce: randomNonce(),
    ...overrides,
  };
}

test('signed message passes verification', () => {
  const seen = new Set();
  const msg = signMessage(message(), key);
  assert.equal(verifyMessage(msg, key, seen).ok, true);
  assert.equal(verifyMessage(msg, key, seen).reason, 'replay');
});

test('rejects stale messages, wrong keys and version mismatch', () => {
  const seen = new Set();
  assert.equal(verifyMessage(signMessage(message({ ts: Date.now() - 60000 }), key), key, seen).reason, 'stale-message');
  assert.equal(verifyMessage(signMessage(message(), key), randomKey(), seen).reason, 'bad-signature');
  assert.equal(verifyMessage(signMessage(message({ v: 99 }), key), key, seen).reason, 'version-mismatch');
  assert.equal(verifyMessage({ ...signMessage(message(), key), sig: 'bad' }, key, seen).reason, 'bad-signature');
});
