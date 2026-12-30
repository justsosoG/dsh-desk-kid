import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
const renderer = readFileSync(new URL('../desktop/renderer.js', import.meta.url), 'utf8');

test('the desktop helper forwards DSH work-state flags with every state message', () => {
  // The renderer reads these from pet:state; the helper used to send only pet/bubble and
  // the kid therefore never followed DSH work (thinking/working/result/success/error).
  assert.match(main, /function hostFlags\(state, guest = false\) \{/);
  for (const flag of ['workState', 'workLinkEnabled', 'dndEnabled', 'nightSleepEnabled', 'breakReminderMinutes']) {
    assert.match(main.slice(main.indexOf('function hostFlags')), new RegExp(flag + ':'), `hostFlags carries ${flag}`);
  }
  assert.match(main, /workState: typeof s\.workState === 'string' \? s\.workState : 'idle'/);
  // both sends: the first one after did-finish-load, and every poll — guests are flagged.
  assert.match(main, /\.\.\.hostFlags\(latestState, pet\.guest === true\),/);
  assert.match(main, /\.\.\.hostFlags\(state, pet\.guest === true\) \}\);/);
  // and the renderer consumes them into its work animation table
  assert.match(renderer, /workState = typeof state\.workState === 'string' \? state\.workState : 'idle';/);
  assert.match(renderer, /if \(typeof state\.workLinkEnabled === 'boolean'\) workLinkEnabled = state\.workLinkEnabled;/);
  assert.match(renderer, /if \(typeof state\.dndEnabled === 'boolean'\) dndEnabled = state\.dndEnabled;/);
  assert.match(renderer, /if \(typeof state\.nightSleepEnabled === 'boolean'\)/);
  assert.match(renderer, /const mins = Number\(state\.breakReminderMinutes\);/);
  // work takes priority over notice/bubbles/walking/idle in updateAnim
  const upd = renderer.slice(renderer.indexOf('function updateAnim'), renderer.indexOf('function bubbleScale'));
  assert.ok(upd.indexOf('else if (workAnim())') < upd.indexOf('else if (bubbleVisible && bubble)'), 'work beats bubbles');
  assert.ok(upd.indexOf('else if (workAnim())') < upd.indexOf('else if (walking)'), 'work beats walking');
  assert.match(renderer, /return WORK_ANIMS\[workState\] \|\| null;/);
});

test('only the local kid follows DSH work state; visiting guests never play work animations', () => {
  const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  const renderer = readFileSync(new URL('../desktop/renderer.js', import.meta.url), 'utf8');
  // Evaluate the real hostFlags helper to check both branches.
  const m = main.match(/function hostFlags\(state, guest = false\) \{[\s\S]*?\n\}/);
  assert.ok(m, 'hostFlags(source, guest) is present');
  const hostFlags = new Function('return (' + m[0] + ')')();
  const display = { workState: 'working', workLinkEnabled: true, dndEnabled: false, nightSleepEnabled: true, breakReminderMinutes: 45 };
  const local = hostFlags(display, false);
  assert.equal(local.workState, 'working');
  assert.equal(local.workLinkEnabled, true);
  const guest = hostFlags(display, true);
  assert.equal(guest.workState, 'idle', 'guest gets no active work state');
  assert.equal(guest.workLinkEnabled, false, 'guest work link is disabled');
  assert.equal(guest.nightSleepEnabled, true, 'other host flags still apply to guests');
  assert.equal(guest.dndEnabled, false);
  assert.equal(guest.breakReminderMinutes, 45);
  // Renderer defense-in-depth: a guest pet never resolves a work animation even if flags leak.
  assert.match(renderer, /if \(!workLinkEnabled \|\| dndEnabled \|\| \(pet && pet\.guest\)\) return null;/);
  // The renderer knows the pet before work animations are evaluated.
  assert.match(renderer, /pet = state\.pet;/);
  assert.match(renderer, /guestEl\.textContent = pet\.guest \? '· 来做客' : '';/);
});
