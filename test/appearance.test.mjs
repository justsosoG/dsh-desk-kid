import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IdentityStore } from '../lib/identity.js';

test('pet size persists and is clamped to the supported range', () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-size-'));
  try {
    const store = new IdentityStore(join(home, 'state.json'));
    assert.equal(store.state.petSize, 462);
    assert.equal(store.setPetSize(600), 600);
    assert.equal(store.setPetSize(100), 260);
    assert.equal(store.setPetSize(9999), 720);
    assert.equal(store.setPetSize('abc'), 720, 'invalid input leaves the current size');
    store.setPetSize(520);
    const reloaded = new IdentityStore(join(home, 'state.json'));
    assert.equal(reloaded.state.petSize, 520);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('walking and size controls are wired through host, web fallback and desktop helper', () => {
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  const renderer = readFileSync(new URL('../desktop/renderer.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../desktop/index.html', import.meta.url), 'utf8');
  const preload = readFileSync(new URL('../desktop/preload.cjs', import.meta.url), 'utf8');
  // Host: size in display payload, appearance api, persisted setting.
  assert.match(index, /petSize: Number\(identity\.state\.petSize\) \|\| 462/);
  assert.match(index, /appearance: \{ petSize/);
  assert.match(index, /path === '\/appearance'/);
  assert.match(index, /identity\.setPetSize\(body\.petSize\)/);
  // Settings UI: slider + apply button inside 大肥鱼设定 (no extra card).
  assert.match(client, /形象大小/);
  assert.match(client, /api\('\/appearance'/);
  assert.match(client, /overlayDims\(data\?\.petSize\)/);
  assert.match(client, /const \[walkingPet, setWalkingPet\] = useState\(null\)/);
  assert.match(client, /walk: '轻快摇摆舞\.webm'/);
  assert.match(client, /requestAnimationFrame\(step\)/);
  assert.match(client, /setWalkingPet\(pet\.id\)/);
  // Desktop helper: auto-walk + size-aware window.
  assert.match(main, /function wanderTick/);
  assert.match(main, /function startWalk/);
  assert.match(main, /function stopWalk/);
  assert.match(main, /function applyPetSize/);
  assert.match(main, /setInterval\(wanderTick, 500\)/);
  assert.match(main, /entry\.width, entry\.height\)/);
  assert.match(main, /petSize,/);
  assert.match(main, /local\/appearance/);
  assert.match(main, /label: '大小'/);
  assert.match(index, /localAppearance/);
  assert.match(index, /setPetSize\(payload\?\.petSize\)/);
  assert.match(renderer, /walk: '轻快摇摆舞\.webm'/);
  assert.match(renderer, /petEl\.style\.transform = 'scale\('/);
  assert.match(renderer, /stage\.width \* \(150 \/ 462\)/);
  assert.match(html, /#pet\.walking \.dpr-film/);
  assert.match(preload, /onWalk\(callback\)/);
});
