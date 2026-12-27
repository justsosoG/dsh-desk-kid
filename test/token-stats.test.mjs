import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IdentityStore } from '../lib/identity.js';

test('token stats track total, per-neighbor and the last call', () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-tokens-'));
  try {
    const store = new IdentityStore(join(home, 'state.json'));
    assert.equal(store.state.tokenStats.totalTokens, 0);
    assert.equal(store.state.tokenStats.last, null);
    store.recordTokenUsage({ inputTokens: 10, outputTokens: 5, totalTokens: 15 }, { peerInstanceId: 'p1', peerName: '邻居甲', kind: 'chat' });
    store.recordTokenUsage({ inputTokens: 20, outputTokens: 10 }, { peerInstanceId: 'p1', peerName: '邻居甲', kind: 'chat' }); // totalTokens omitted → in+out
    store.recordTokenUsage({ inputTokens: 100, outputTokens: 50, totalTokens: 150 }, { kind: 'portrait' });
    const ts = store.state.tokenStats;
    assert.equal(ts.calls, 3);
    assert.equal(ts.inputTokens, 130);
    assert.equal(ts.outputTokens, 65);
    assert.equal(ts.totalTokens, 195);
    assert.equal(ts.peers.p1.calls, 2);
    assert.equal(ts.peers.p1.totalTokens, 45, 'per-neighbor total = 15 + 30');
    assert.equal(ts.peers.p1.inputTokens, 30);
    assert.equal(ts.peers.p1.outputTokens, 15);
    assert.equal(ts.peers.p1.lastTotalTokens, 30);
    assert.ok(ts.peers.p1.lastAt > 0);
    assert.equal(ts.portrait.calls, 1);
    assert.equal(ts.portrait.totalTokens, 150);
    assert.equal(ts.portrait.lastTotalTokens, 150);
    assert.ok(ts.portrait.lastAt > 0);
    assert.equal(ts.last.kind, 'portrait');
    assert.equal(ts.last.totalTokens, 150);
    assert.equal(ts.last.inputTokens, 100);
    // Persisted.
    const reloaded = new IdentityStore(join(home, 'state.json'));
    assert.equal(reloaded.state.tokenStats.totalTokens, 195);
    assert.equal(reloaded.state.tokenStats.peers.p1.totalTokens, 45);
    // Older state files without tokenStats are normalized.
    assert.equal(store.recordTokenUsage({}), null);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
