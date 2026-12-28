import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
const renderer = readFileSync(new URL('../desktop/renderer.js', import.meta.url), 'utf8');

test('the desktop helper forwards DSH work-state flags with every state message', () => {
  // The renderer reads these from pet:state; the helper used to send only pet/bubble and
  // the kid therefore never followed DSH work (thinking/working/result/success/error).
  assert.match(main, /function hostFlags\(state\) \{/);
  for (const flag of ['workState', 'workLinkEnabled', 'dndEnabled', 'nightSleepEnabled', 'breakReminderMinutes']) {
    assert.match(main.slice(main.indexOf('function hostFlags')), new RegExp(flag + ':'), `hostFlags carries ${flag}`);
  }
  assert.match(main, /workState: typeof s\.workState === 'string' \? s\.workState : 'idle'/);
  // both sends: the first one after did-finish-load, and every poll
  assert.match(main, /\.\.\.hostFlags\(latestState\),/);
  assert.match(main, /\.\.\.hostFlags\(state\) \}\);/);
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
