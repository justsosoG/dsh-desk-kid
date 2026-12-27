import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IdentityStore } from '../lib/identity.js';
import { createChat } from '../lib/chat.js';
import { normalizeConfig } from '../lib/config.js';
import { randomNonce, signMessage } from '../lib/crypto.js';
import { broadcastTargets } from '../lib/discovery.js';

test('auto reply uses the LLM content-block shape and replies in the background', async () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-roam-chat-'));
  const received = [];
  const peerServer = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((resolve) => peerServer.listen(0, '127.0.0.1', resolve));
  const peerPort = peerServer.address().port;
  try {
    const a = new IdentityStore(join(home, 'a.json'));
    const b = new IdentityStore(join(home, 'b.json'));
    const key = 'shared-test-key';
    a.state.deviceName = 'Node-A';
    b.upsertPeer({ instanceId: a.state.instanceId, deviceName: 'Node-A', addresses: [`127.0.0.1:${peerPort}`] }, key);
    const seenOptions = [];
    let release;
    const gate = new Promise((r) => { release = r; });
    const ctx = {
      agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'm1' }) },
      llm: {
        async *stream(options) {
          seenOptions.push(options);
          await gate;
          yield { type: 'text-delta', index: 0, text: '你好呀，"大肥鱼"！' };
          yield { type: 'finish', reason: { kind: 'stop' } };
        },
      },
    };
    const chat = createChat({
      identity: b, config: normalizeConfig({ autoReply: true, minReplyIntervalMs: 0 }), ctx,
      getLocalPetIds: () => ['main'],
    });
    const incoming = signMessage({
      t: 'pet.message', v: 1, instanceId: a.state.instanceId,
      from: { instanceId: a.state.instanceId, name: '大肥鱼', petId: 'main' },
      to: { instanceId: b.state.instanceId, petId: 'main' },
      kind: 'greet', text: '来串门啦', seq: 1, ts: Date.now(), nonce: randomNonce(),
    }, key);
    const started = Date.now();
    const result = await chat.receive(incoming, key, { alreadyVerified: true });
    assert.equal(result.ok, true);
    assert.ok(Date.now() - started < 500, 'receive must answer without waiting for the model');
    const bubbles = b.activeBubbles();
    assert.equal(bubbles.length, 1);
    assert.ok(bubbles[0].text.includes('来串门啦'));
    assert.equal(bubbles[0].petId, 'main');
    // Let the generator finish and deliver the background reply.
    release();
    const deadline = Date.now() + 2000;
    while (received.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    assert.equal(received.length, 1);
    assert.equal(received[0].kind, 'reply');
    assert.equal(received[0].text, '你好呀， 大肥鱼 ！');
    const opts = seenOptions[0];
    assert.equal(opts.provider, 'fake');
    assert.equal(opts.messages[0].role, 'user');
    assert.deepEqual(opts.messages[0].content, [{ type: 'text', text: '来串门啦' }]);
    assert.equal('maxTokens' in opts, false);
    assert.equal(b.state.pendingMessages.length, 0);
  } finally {
    await new Promise((r) => peerServer.close(r));
    rmSync(home, { recursive: true, force: true });
  }
});

test('broadcast targets include limited broadcast and never a bare unicast-only list', () => {
  const targets = broadcastTargets();
  assert.ok(targets.includes('255.255.255.255'));
  for (const t of targets) {
    assert.match(t, /^\d+\.\d+\.\d+\.\d+$/);
    assert.notEqual(t, '127.0.0.1');
  }
});
