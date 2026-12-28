import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SKINS, DEFAULT_SKIN, normalizeSkin, skinById, skinFilter } from '../lib/skins.js';
import { IdentityStore, publicPet } from '../lib/identity.js';

test('the coat table is a fixed, safe vocabulary', () => {
  assert.equal(SKINS.length, 7);
  assert.equal(new Set(SKINS.map((x) => x.id)).size, SKINS.length);
  assert.equal(normalizeSkin('MATCHA'), 'matcha');
  assert.equal(normalizeSkin('invert(1); url(evil)'), DEFAULT_SKIN, 'only known ids survive');
  assert.equal(skinById('nope').id, DEFAULT_SKIN);
  for (const skin of SKINS) {
    assert.match(skin.accent, /^#[0-9a-f]{6}$/);
    assert.ok(/^none$|^(hue-rotate|saturate|brightness|sepia|contrast)\(/.test(skin.filter), skin.id + ' filter is a plain CSS function list');
    assert.ok(!/[;"'\\]/.test(skin.filter), 'no injection into a style attribute');
  }
});

test('coats persist on the kid and travel to neighbours and guests', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-kid-coat-'));
  try {
    const store = new IdentityStore(join(dir, 'state.json'));
    const adopted = store.adopt('小豆', 'grape');
    assert.equal(adopted.ok, true);
    assert.equal(adopted.pet.skin, 'grape');
    assert.equal(adopted.pet.skinFilter, skinFilter('grape'));
    assert.equal(new IdentityStore(join(dir, 'state.json')).availableLocalPets()[0].skin, 'grape');
    assert.equal(store.setPetSkin('bogus'), DEFAULT_SKIN, 'unknown coat falls back');
    assert.equal(publicPet({ id: 'g1', name: '访客' }).skinFilter, skinFilter(DEFAULT_SKIN));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('both surfaces paint the coat on the character, not on the words', () => {
  const html = readFileSync(new URL('../desktop/index.html', import.meta.url), 'utf8');
  const renderer = readFileSync(new URL('../desktop/renderer.js', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(html, /\.dpr-film \{[\s\S]{0,420}filter: var\(--skin-filter, none\);/);
  assert.match(renderer, /setProperty\('--skin-filter'/);
  assert.match(client, /const coat = props\.filter \|\| 'none'/);
  assert.match(client, /style: \{ \.\.\.layer, filter: coat/);
  assert.match(index, /path === '\/pet\/skin'/);
  assert.match(index, /skins: SKINS/);
});
