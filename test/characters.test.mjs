import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  CHARACTERS, DEFAULT_CHARACTER, normalizeCharacter, characterPack, characterById, enabledCharacters,
} from '../lib/characters.js';
import { IdentityStore, publicPet } from '../lib/identity.js';

/** Flip a character's availability for one test, then put it back. */
function withEnabled(id, value, fn) {
  const entry = CHARACTERS.find((c) => c.id === id);
  const was = entry.enabled;
  entry.enabled = value;
  try {
    return fn();
  } finally {
    entry.enabled = was;
  }
}

test('character registry is a small closed vocabulary with real packs', () => {
  assert.deepEqual(CHARACTERS.map((c) => c.id), ['whale', 'yoyo']);
  assert.equal(DEFAULT_CHARACTER, 'whale');
  assert.equal(characterPack('whale'), 'actions');
  assert.equal(characterById('nope').id, DEFAULT_CHARACTER);
  // Junk must not leak out as a path.
  assert.equal(normalizeCharacter('../../etc'), DEFAULT_CHARACTER);
  assert.equal(normalizeCharacter(''), DEFAULT_CHARACTER);
  assert.equal(normalizeCharacter(undefined), DEFAULT_CHARACTER);
  for (const c of CHARACTERS) {
    assert.ok(c.name && c.hint && c.accent && c.suggest, `${c.id} carries UI copy`);
  }
});

test('a disabled character is hidden from the picker and coerced away', () => {
  // yoyo酱 ships but is parked: not offered, not settable, not rendered.
  assert.deepEqual(enabledCharacters().map((c) => c.id), ['whale']);
  assert.equal(normalizeCharacter('yoyo'), DEFAULT_CHARACTER);
  assert.equal(characterPack('yoyo'), 'actions');
  const pet = publicPet({ id: 'main', name: '悠悠', species: 'yoyo' });
  assert.equal(pet.species, DEFAULT_CHARACTER);
  assert.equal(pet.pack, 'actions');
  // Re-enabling is a one-word change and everything lights up again.
  withEnabled('yoyo', true, () => {
    assert.deepEqual(enabledCharacters().map((c) => c.id), ['whale', 'yoyo']);
    assert.equal(publicPet({ id: 'main', species: 'yoyo' }).pack, 'actions-yoyo');
  });
});

test('the look travels with the pet record', () => {
  withEnabled('yoyo', true, () => {
    const pet = publicPet({ id: 'main', name: '悠悠', species: 'yoyo' });
    assert.equal(pet.species, 'yoyo');
    assert.equal(pet.pack, 'actions-yoyo');
  });
  // Guests adopted from an older host (no species field) still render.
  const legacy = publicPet({ id: 'main', name: '大肥鱼' });
  assert.equal(legacy.species, DEFAULT_CHARACTER);
  assert.equal(legacy.pack, 'actions');
});

test('every shipped character pack covers the same 115 actions', () => {
  const original = readdirSync(join(import.meta.dirname, '..', 'assets', 'actions'))
    .filter((f) => f.endsWith('.webm')).sort();
  assert.equal(original.length, 115, 'the original pack is the reference');
  // Disabled packs are checked too: re-enabling must not ship a half pack.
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
    withEnabled('yoyo', true, () => {
      assert.equal(store.setPetSpecies('yoyo'), 'yoyo');
      assert.equal(store.petSpecies(), 'yoyo');
      assert.equal(store.availableLocalPets()[0].pack, 'actions-yoyo');
    });
    // Parked again: the stored id is coerced back to the shipped character.
    assert.equal(store.setPetSpecies('yoyo'), DEFAULT_CHARACTER);
    const again = new IdentityStore(join(home, 'state.json'));
    assert.equal(again.petSpecies(), DEFAULT_CHARACTER);
    assert.equal(store.setPetSpecies('bogus'), DEFAULT_CHARACTER);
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
  // The picker only ever sees enabled characters.
  assert.match(index, /characters: enabledCharacters\(\)/);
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
