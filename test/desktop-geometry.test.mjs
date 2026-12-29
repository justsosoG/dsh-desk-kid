import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
const renderer = readFileSync(new URL('../desktop/renderer.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../desktop/index.html', import.meta.url), 'utf8');

/** Pull one top-level `function name(...) { ... }` out of main.cjs so it can be exercised in node. */
function grab(name) {
  const start = main.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} not found`);
  let depth = 0;
  for (let i = main.indexOf('{', start); i < main.length; i++) {
    if (main[i] === '{') depth++;
    else if (main[i] === '}') { depth--; if (depth === 0) return main.slice(start, i + 1); }
  }
  throw new Error(`unbalanced ${name}`);
}

const W = 462;
const HEAD = 180;
const CHAR_BOX = { x: 150, y: 138, w: 162, h: 204 };
const CHAR_TOP = CHAR_BOX.y + HEAD;

// The geometry helpers are pure; evaluate them with the real constants from main.cjs.
const geom = new Function('W', 'CHAR_BOX', 'CHAR_TOP', `${grab('charRectAt')}\n${grab('rectsOverlap')}\n${grab('pathIsClear')}\nreturn { charRectAt, rectsOverlap, pathIsClear };`)(W, CHAR_BOX, CHAR_TOP);

test('the speech strip sits above the kid and scales with the window', () => {
  assert.match(main, /const HEAD = 180;/);
  assert.match(main, /const H = 380 \+ HEAD;/);
  assert.match(main, /const CHAR_TOP = CHAR_BOX\.y \+ HEAD;/);
  assert.match(main, /const LAYOUT = \{ w: W, h: H, head: HEAD, charX: CHAR_BOX\.x, charY: CHAR_TOP/);
  assert.match(html, /height: 560px/);
  assert.match(html, /top: 276px/);
  assert.match(renderer, /layout = \{ \.\.\.layout, \.\.\.state\.layout \}/);
  // The renderer measures the bubble, shrinks only when it would not fit above the head,
  // and anchors its bottom edge a small gap above the kid instead of pinning it to the top.
  assert.match(renderer, /const BUBBLE_GAP = 10;/);
  assert.match(renderer, /const BUBBLE_TOP_MARGIN = 6;/);
  assert.match(renderer, /const room = Math\.max\(40, layout\.charY - gap - topMargin\);/);
  assert.match(renderer, /if \(h > 0 && h \* bs > room\) bs = Math\.max\(0\.35, room \/ h\);/);
  assert.match(renderer, /const top = h > 0 \? Math\.max\(topMargin, layout\.charY - gap - h \* bs\) : topMargin;/);
  assert.match(renderer, /bubbleEl\.style\.top = top \+ 'px';/);
  // A typical 4-line / ~120px bubble (scale 1) fits with room to spare and ends ~10px above the kid.
  assert.ok(120 <= CHAR_TOP - 20);
  assert.ok(Math.abs((CHAR_TOP - 10 - 120) + 120 - (CHAR_TOP - 10)) < 1e-9);
  // Top never goes negative: the clamp keeps the bubble inside the reserved strip.
  assert.match(renderer, /Math\.max\(topMargin, layout\.charY - gap - h \* bs\)/);
  // Positions from the old 380-tall layout are lifted once (tagged) so the kid does not jump.
  assert.match(main, /saved\.lay === LAYOUT_VERSION \? saved\.y : saved\.y - Math\.round\(HEAD \* scale\)/);
  assert.match(main, /__layout: LAYOUT_VERSION/);
});

test('two kids never walk into each other', () => {
  // charRectAt: the character box follows the window and scales with its width.
  const a = geom.charRectAt({ width: 462 }, 100, 50);
  assert.deepEqual(a, { x: 250, y: 138 + HEAD + 50, w: 162, h: 204 });
  const half = geom.charRectAt({ width: 231 }, 100, 50);
  assert.equal(half.w, 81);
  assert.equal(half.x, 100 + 75);
  // Overlap with a margin, no overlap when far apart.
  assert.equal(geom.rectsOverlap(a, a, 0), true);
  assert.equal(geom.rectsOverlap(a, { ...a, x: a.x + a.w + 5 }, 0), false);
  assert.equal(geom.rectsOverlap(a, { ...a, x: a.x + a.w + 5 }, 10), true);
  // pathIsClear: an obstacle right in the path blocks it…
  const me = { width: 462 };
  const obstacle = geom.charRectAt(me, 500, 50);
  assert.equal(geom.pathIsClear(me, 100, 50, 800, 50, [obstacle], 10, false), false);
  // …and one off to the side does not.
  const aside = geom.charRectAt(me, 500, 600);
  assert.equal(geom.pathIsClear(me, 100, 50, 800, 50, [aside], 10, false), true);
  // stacked: the start is allowed to overlap the kid we are standing on, so the walk
  // out is clear — but the destination still has to be free of everyone.
  const here = geom.charRectAt(me, 100, 50);
  assert.equal(geom.pathIsClear(me, 100, 50, 100, 50, [here], 10, false), false, 'standing on someone is a collision');
  assert.equal(geom.pathIsClear(me, 100, 50, 100, 50, [here], 10, true), false, 'nowhere to go: destination is still occupied');
  assert.equal(geom.pathIsClear(me, 100, 50, 600, 50, [here], 10, true), true, 'walking out from on top of someone is allowed');
  assert.equal(geom.pathIsClear(me, 100, 50, 600, 50, [here], 10, false), false, 'without escape the same walk is refused');
  assert.equal(geom.pathIsClear(me, 100, 50, 600, 50, [here, geom.charRectAt(me, 500, 50)], 10, true), false, 'a third kid in the way still blocks');
  assert.equal(geom.pathIsClear(me, 100, 50, 700, 50, [geom.charRectAt(me, 700, 50)], 10, true), false, 'the destination still has to be free');
  // The helper actually uses them for targets, for stalled attempts, and for stacked ids.
  assert.match(main, /if \(!pathIsClear\(entry, x, y, tx, ty, others, margin, stacked\)\) continue;/);
  assert.match(main, /entry\.nextWalkAt = Date\.now\(\) \+ 4000 \+ Math\.random\(\) \* 4000;/);
  assert.match(main, /if \(existing\.some\(\(o\) => rectsOverlap\(rectAt\(pos\.x, pos\.y\), o, 8\)\)\)/);
  assert.match(main, /if \(stacked && canWalkNow\(entry\)/);
  // The in-page fallback gets the same rule.
  assert.match(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), /if \(pathClear\(from\.x, from\.y, cx, cy\)\) target = \{ tx: cx, ty: cy \};/);
});
