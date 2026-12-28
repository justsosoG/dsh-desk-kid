import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FOODS, GIFTS, GAME_MOVES, judgeGame } from '../lib/rewards.js';
import { IdentityStore, friendshipTitle } from '../lib/identity.js';
import { normalizeConfig } from '../lib/config.js';

const ACTIONS = new URL('../assets/actions/', import.meta.url);

test('feeding/gift catalogues map to real original animations and rock-paper-scissors rules are right', () => {
  const foods = Object.values(FOODS);
  assert.ok(foods.length >= 8);
  for (const food of foods) {
    assert.ok(existsSync(new URL(encodeURIComponent(food.anim), ACTIONS)), `${food.anim} exists`);
    assert.ok(food.label && food.text && food.affection > 0);
  }
  assert.equal(FOODS.fish.anim, '大口吃零食.webm');
  assert.equal(FOODS.hotpot.anim, '涮火锅.webm');
  const gifts = Object.values(GIFTS);
  assert.ok(gifts.length >= 5);
  for (const gift of gifts) assert.ok(gift.label && gift.emoji && gift.text);
  assert.equal(judgeGame('rock', 'rock'), 'draw');
  assert.equal(judgeGame('rock', 'scissors'), 'win');
  assert.equal(judgeGame('scissors', 'rock'), 'lose');
  assert.equal(judgeGame('paper', 'rock'), 'win');
  assert.equal(judgeGame('scissors', 'paper'), 'win');
  assert.equal(judgeGame('rock', 'paper'), 'lose');
  assert.deepEqual(Object.keys(GAME_MOVES), ['rock', 'scissors', 'paper']);
});

test('staticPeers accepts host:port strings and normalizes them for cross-segment discovery', () => {
  assert.deepEqual(normalizeConfig({}).staticPeers, []);
  assert.deepEqual(normalizeConfig({ staticPeers: ['10.168.1.65:43819', 'bad', 'pet-host.local:1234'] }).staticPeers, ['10.168.1.65:43819', 'pet-host.local:1234']);
  assert.deepEqual(normalizeConfig({ staticPeers: '10.168.1.65:43819, 192.168.31.183:54772' }).staticPeers, ['10.168.1.65:43819', '192.168.31.183:54772']);
  assert.equal(normalizeConfig({}).lanPort, 0);
  assert.equal(normalizeConfig({ lanPort: 7342 }).lanPort, 7342);
});

test('feeding bumps affection; friendship scores map to titles and keep counters', () => {
  assert.equal(friendshipTitle(0), '新朋友');
  assert.equal(friendshipTitle(5), '熟客');
  assert.equal(friendshipTitle(20), '常客');
  assert.equal(friendshipTitle(50), '老铁');
  const dir = mkdtempSync(join(tmpdir(), 'desk-kid-feat-'));
  try {
    const store = new IdentityStore(join(dir, 'state.json'));
    assert.equal(store.state.petStats.affection, 0);
    const s1 = store.recordFeed('fish', 2);
    assert.equal(s1.affection, 2);
    assert.equal(s1.feedCount, 1);
    assert.equal(s1.lastFood, 'fish');
    const s2 = store.recordFeed('hotpot', 3);
    assert.equal(s2.affection, 5);
    assert.equal(s2.feedCount, 2);
    const f1 = store.bumpFriendship('peer-1', { score: 5, visits: 1, giftsSent: 1 });
    assert.equal(f1.score, 5);
    assert.equal(f1.visits, 1);
    assert.equal(f1.giftsSent, 1);
    assert.equal(f1.giftsReceived, 0);
    assert.ok(f1.lastGiftAt > 0);
    const f2 = store.bumpFriendship('peer-1', { score: 1, giftsReceived: 1, games: 1 });
    assert.equal(f2.score, 6);
    assert.equal(f2.visits, 1, 'counters accumulate');
    assert.equal(f2.giftsReceived, 1);
    assert.equal(f2.games, 1);
    assert.equal(friendshipTitle(f2.score), '熟客');
    // Policy switches for auto roam / DND / work link persist.
    const p = store.setPolicy({ autoRoam: true, autoRoamAfterMinutes: 15, autoVisitMinutes: 10, dndEnabled: true, workLinkEnabled: false });
    assert.equal(p.autoRoam, true);
    assert.equal(p.autoRoamAfterMinutes, 15);
    assert.equal(p.autoVisitMinutes, 10);
    assert.equal(p.dndEnabled, true);
    assert.equal(p.workLinkEnabled, false);
    assert.equal(store.setPolicy({ autoRoamAfterMinutes: 99999 }).autoRoamAfterMinutes, 1440, 'minutes are clamped');
    const reloaded = new IdentityStore(join(dir, 'state.json'));
    assert.equal(reloaded.state.autoRoam, true);
    assert.equal(reloaded.state.dndEnabled, true);
    assert.equal(reloaded.state.workLinkEnabled, false);
    assert.equal(reloaded.state.petStats.affection, 5);
    assert.equal(reloaded.state.friendships['peer-1'].score, 6);
    assert.equal(store.setLocalPetName('  小蓝鲸  '), '小蓝鲸');
    assert.equal(store.state.localPets[0].name, '小蓝鲸');
    assert.equal(store.setLocalPetName('   '), null, 'blank pet name is rejected');
    assert.equal(store.setLocalPetName('x'.repeat(40)), null, 'overlong pet name is rejected');
    const reloaded2 = new IdentityStore(join(dir, 'state.json'));
    assert.equal(reloaded2.state.localPets[0].name, '小蓝鲸');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bubble duration scales with text length and never falls below the request', async () => {
  const { bubbleDuration, IdentityStore } = await import('../lib/identity.js');
  assert.ok(bubbleDuration('我回来啦～') >= 4500, 'short line has a floor');
  const long = '爸爸我先去 pet-roam-test 家找小伙伴玩啦，就去拼拼图吃点小零食，玩一会儿就回来，你别担心我呀！';
  assert.ok(bubbleDuration(long) > bubbleDuration('拜拜'), 'longer text stays longer');
  assert.ok(bubbleDuration(long) <= 15000, 'capped');
  const dir = mkdtempSync(join(tmpdir(), 'roam-bubble-'));
  try {
    const store = new IdentityStore(join(dir, 'state.json'));
    const b = store.pushBubble({ petId: 'main', text: long, kind: 'farewell', durationMs: 2600 });
    assert.ok(b.expiresAt - b.createdAt >= bubbleDuration(long), 'never shorter than requested-vs-length max');
    const short = store.pushBubble({ petId: 'main', text: '早', kind: 'greet', durationMs: 9000 });
    assert.ok(short.expiresAt - short.createdAt >= 9000, 'respects a longer explicit request');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
