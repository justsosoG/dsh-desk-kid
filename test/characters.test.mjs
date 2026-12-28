import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CHARACTERS, DEFAULT_CHARACTER, normalizeCharacter, characterPack, characterById } from '../lib/characters.js';
import { IdentityStore, publicPet } from '../lib/identity.js';

test('character registry is a small closed vocabulary with real packs', () => {
  assert.deepEqual(CHARACTERS.map((c) => c.id), ['whale', 'yoyo']);
  assert.equal(DEFAULT_CHARACTER, 'whale');
  assert.equal(characterPack('yoyo'), 'actions-yoyo');
  assert.equal(characterPack('whale'), 'actions');
  // Anything unknown falls back instead of throwing or leaking a path.
  assert.equal(normalizeCharacter('YOYO'), 'yoyo');
  assert.equal(normalizeCharacter('../../etc'), DEFAULT_CHARACTER);
  assert.equal(normalizeCharacter(''), DEFAULT_CHARACTER);
  assert.equal(normalizeCharacter(undefined), DEFAULT_CHARACTER);
  assert.equal(characterById('nope').id, DEFAULT_CHARACTER);
  for (const c of CHARACTERS) {
    assert.ok(c.name && c.hint && c.accent && c.suggest, `${c.id} carries UI copy`);
  }
});

test('every shipped character pack covers the same 115 actions', () => {
  const original = readdirSync(join(import.meta.dirname, '..', 'assets', 'actions'))
    .filter((f) => f.endsWith('.webm')).sort();
  assert.equal(original.length, 115, 'the original pack is the reference');
  for (const c of CHARACTERS) {
    const dir = join(import.meta.dirname, '..', 'assets', c.pack);
    assert.ok(existsSync(join(dir, 'index.json')), `${c.pack} ships a manifest`);
    const files = readdirSync(dir).filter((f) => f.endsWith('.webm')).sort();
    assert.deepEqual(files, original, `${c.id} has one clip per original action, same names`);
    // A manifest entry that points at a missing file would 404 in the renderer.
    const manifest = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
    const listed = [manifest.idle, manifest.turn, manifest.drag, ...(manifest.clicks || [])]
      .concat(...(manifest.categories || []).map((x) => x.actions || []));
    for (const file of listed) assert.ok(files.includes(file), `${c.id}: manifest lists ${file}`);
  }
});

test('the look travels with the pet record', () => {
  const pet = publicPet({ id: 'main', name: '悠悠', species: 'yoyo' });
  assert.equal(pet.species, 'yoyo');
  assert.equal(pet.pack, 'actions-yoyo');
  // Guests adopted from an older host (no species field) still render.
  const legacy = publicPet({ id: 'main', name: '大肥鱼' });
  assert.equal(legacy.species, DEFAULT_CHARACTER);
  assert.equal(legacy.pack, 'actions');
  assert.equal(publicPet({ id: 'x', name: 'y', species: '../escape' }).species, DEFAULT_CHARACTER);
});

test('identity stores and switches the local kid character', () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-species-'));
  try {
    // With the adoption gate on there is no kid yet, so there is nothing to re-skin.
    const gated = new IdentityStore(join(home, 'gated.json'), null, { adoptGate: true });
    assert.equal(gated.petSpecies(), '');
    assert.equal(gated.setPetSpecies('yoyo'), null);
    const store = new IdentityStore(join(home, 'state.json'));
    store.adopt('悠悠');
    assert.equal(store.petSpecies(), DEFAULT_CHARACTER);
    assert.equal(store.setPetSpecies('yoyo'), 'yoyo');
    assert.equal(store.petSpecies(), 'yoyo');
    assert.equal(store.availableLocalPets()[0].pack, 'actions-yoyo');
    // Persisted across a reload, and junk is refused rather than trusted.
    const again = new IdentityStore(join(home, 'state.json'));
    assert.equal(again.petSpecies(), 'yoyo');
    assert.equal(again.setPetSpecies('bogus'), DEFAULT_CHARACTER);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('asset routing resolves per character and falls back to the original pack', () => {
  const index = readFileSync(join(import.meta.dirname, '..', 'index.js'), 'utf8');
  assert.match(index, /function resolveAsset\(species, name\)/);
  assert.match(index, /ASSET_MAPS\.get\(pack\)\?\.get\(name\) \|\| ASSET_MAPS\.get\('actions'\)\?\.get\(name\)/);
  assert.match(index, /for \(const character of CHARACTERS\)[\s\S]*?existsSync\(dir\)[\s\S]*?buildAssetMap\(dir\)/);
  assert.match(index, /const \[species, name\] = slash >= 0/);
  assert.match(index, /serveAsset\(name, req, res, species\)/);
  assert.match(index, /path === '\/pet\/species'/);
  assert.match(index, /characters: CHARACTERS/);
});

test('helper and page fallback both render from the selected pack', () => {
  const client = readFileSync(join(import.meta.dirname, '..', 'client.js'), 'utf8');
  const main = readFileSync(join(import.meta.dirname, '..', 'desktop', 'main.cjs'), 'utf8');
  const renderer = readFileSync(join(import.meta.dirname, '..', 'desktop', 'renderer.js'), 'utf8');
  // Web overlay: URL carries the character, and a swap remounts the canvas.
  assert.match(client, /ASSET_URL \+ encodeURIComponent\(species\) \+ '\/' \+ encodeURIComponent\(anim\)/);
  assert.match(client, /\[anim, species\]/);
  assert.match(client, /key: `\$\{p\.id\}:\$\{p\.species \|\| 'whale'\}`/);
  // Native helper: bases are published, and the renderer reloads on a look swap.
  assert.match(main, /const VIDEO_BASES = \{ whale: VIDEO_BASE \}/);
  assert.match(main, /videoBases: VIDEO_BASES/g);
  assert.match(renderer, /videoBases\[\(pet && pet\.species\) \|\| 'whale'\] \|\| videoBase/);
  assert.match(renderer, /currentAnim === name && base === currentBase/);
  assert.match(renderer, /pet\.species !== prevSpecies\) setAnim\(/);
});
