import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';

const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
const picker = readFileSync(new URL('../desktop/circle.html', import.meta.url), 'utf8');
const ring = readFileSync(new URL('../desktop/circle-ring.html', import.meta.url), 'utf8');
const preload = readFileSync(new URL('../desktop/circle-preload.cjs', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');

const W = 462;
const HEAD = 180;
const CHAR_BOX = { x: 150, y: 138, w: 162, h: 204 };
const CHAR_TOP = CHAR_BOX.y + HEAD;

function grab(name) {
  const start = main.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} not found in main.cjs`);
  let depth = 0;
  for (let i = main.indexOf('{', start); i < main.length; i++) {
    if (main[i] === '{') depth++;
    else if (main[i] === '}') { depth--; if (depth === 0) return main.slice(start, i + 1); }
  }
  throw new Error(`unbalanced ${name}`);
}
const geom = new Function('W', 'CHAR_BOX', 'CHAR_TOP', [
  grab('charRectAt'), grab('rectsOverlap'), grab('pathIsClear'), grab('charCenterAt'),
  grab('circleHalfDiagonal'), grab('charInsideCircle'), grab('pickCircleTarget'),
  'return { charRectAt, charCenterAt, circleHalfDiagonal, charInsideCircle, pickCircleTarget };',
].join('\n'))(W, CHAR_BOX, CHAR_TOP);

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const entry = { width: 462 };

test('the play-circle fence is wired to the right-click menu and desktop helper files', () => {
  // Entry is in the local pet's right-click menu.
  assert.match(main, /label: playCircle \? '重画活动圈…' : '画活动圈…'/);
  assert.match(main, /click: \(\) => openCirclePicker\(entry\)/);
  assert.match(main, /label: '清除活动圈', click: \(\) => clearPlayCircle\(entry\)/);
  // Circle is persisted next to the position file and restored with the helper.
  assert.match(main, /const CIRCLE_FILE = POSITION_FILE \? path\.join\(path\.dirname\(POSITION_FILE\), 'play-circle\.json'\) : '';/);
  assert.match(main, /function loadPlayCircle\(\)/);
  assert.match(main, /function savePlayCircle\(\)/);
  assert.match(main, /function syncPlayCircleRing\(\)/);
  assert.match(main, /loadPlayCircle\(\);\n  syncPlayCircleRing\(\);/);
  // Ring window is transparent, click-through, always on top and does not take focus.
  assert.match(main, /ring\.setIgnoreMouseEvents\(true, \{ forward: true \}\)/);
  assert.match(main, /focusable: false/);
  assert.match(main, /ring\.showInactive\(\)/);
  // Picker overlay is a full-display window with Escape support and validation.
  assert.match(main, /function openCirclePicker\(entry\)/);
  assert.match(main, /new BrowserWindow\(\{[\s\S]*?width: area\.width,[\s\S]*?height: area\.height/);
  assert.match(main, /input\.type === 'keyDown' && input\.key === 'Escape'/);
  assert.match(main, /if \(r < minR\) return;/);
  assert.match(main, /playCircle = \{ cx: Math\.round\(area\.x \+ lx\), cy: Math\.round\(area\.y \+ ly\), r \}/);
  assert.match(main, /ipcMain\.on\('circle:save'/);
  assert.match(main, /ipcMain\.on\('circle:cancel'/);
  // Auto-walk uses the circle; guests are not fenced; manual drags are allowed but
  // the kid hurries back inside afterwards.
  assert.match(main, /const circle = playCircle && entry\.pet && !entry\.pet\.guest \? playCircle : null;/);
  assert.match(main, /if \(circle\) \{\n    target = pickCircleTarget\(entry, x, y, circle, others, margin, stacked\);/);
  assert.match(main, /if \(circlePicker && !circlePicker\.isDestroyed\(\)\) return false;/);
  assert.match(main, /if \(playCircle && entry\.pet && !entry\.pet\.guest\)/);
  assert.match(main, /if \(!charInsideCircle\(entry, px, py, playCircle\)\) entry\.nextWalkAt = Date\.now\(\) \+ 1200;/);
  // Existing walk paths outside a circle are untouched.
  assert.match(main, /if \(!pathIsClear\(entry, x, y, tx, ty, others, margin, stacked\)\) continue;/);
  // No host/network changes are needed: circle lives entirely in the desktop helper.
  assert.ok(!index.includes('play-circle'), 'host does not need a new endpoint for the desktop-only circle');
  assert.equal(index.includes('circlePicker'), false);
});

test('desktop pages and preload exist and are self-contained', () => {
  for (const f of ['desktop/circle.html', 'desktop/circle-ring.html', 'desktop/circle-preload.cjs']) {
    assert.ok(existsSync(new URL('../' + f, import.meta.url)), `${f} exists`);
  }
  assert.match(preload, /exposeInMainWorld\('circlePicker'/);
  assert.match(preload, /ipcRenderer\.send\('circle:save'/);
  assert.match(preload, /ipcRenderer\.send\('circle:cancel'/);
  assert.match(picker, /按住鼠标从圆心拖到圈边，松开完成 · Esc 取消/);
  assert.match(picker, /孩子只在这个圈里自动走动/);
  assert.match(picker, /window\.addEventListener\('pointerdown'/);
  assert.match(picker, /window\.addEventListener\('pointermove'/);
  assert.match(picker, /window\.addEventListener\('pointerup', finish\)/);
  assert.match(picker, /ev\.key === 'Escape'/);
  assert.match(picker, /api\.save\(\{ x: sx, y: sy, r: curR \}\)/);
  assert.match(picker, /var minR = Math\.max\(40, Number\(q\.get\('minR'\)\) \|\| 120\)/);
  assert.match(picker, /这里太靠边了/);
  assert.match(ring, /border-radius: 50%/);
  assert.match(ring, /border: 2px dashed rgba\(252, 211, 77/);
  assert.match(ring, /left: 10px;[\s\S]*right: 10px;/);
});

test('circle targets always keep the whole character inside the circle (even when starting outside)', () => {
  const circle = { cx: 700, cy: 500, r: 300 };
  // Start is outside the move disk and outside the circle body: the next automatic walk must aim inside.
  const outside = { x: 120, y: 80 };
  assert.equal(geom.charInsideCircle(entry, outside.x, outside.y, circle), false);
  let targets = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const t = geom.pickCircleTarget(entry, outside.x, outside.y, circle, [], 18, false, rng(seed));
    assert.ok(t, 'a target is found in an empty circle');
    targets++;
    assert.equal(geom.charInsideCircle(entry, t.tx, t.ty, circle), true, 'whole character inside the circle');
    const c = geom.charCenterAt(entry, t.tx, t.ty);
    assert.ok(Math.hypot(c.x - circle.cx, c.y - circle.cy) + geom.circleHalfDiagonal(entry) <= circle.r + 1.01);
  }
  assert.ok(targets === 40);
  // Inside the circle: successive targets are inside and vary (no fixed parking spot).
  const inside = { x: Math.round(700 - (CHAR_BOX.x + CHAR_BOX.w / 2)), y: Math.round(500 - (CHAR_TOP + CHAR_BOX.h / 2)) };
  const seen = new Set();
  const random = rng(12345);
  for (let i = 0; i < 30; i++) {
    const t = geom.pickCircleTarget(entry, inside.x, inside.y, circle, [], 18, false, random);
    assert.ok(t, 'target from inside');
    assert.equal(geom.charInsideCircle(entry, t.tx, t.ty, circle), true);
    seen.add(`${t.tx},${t.ty}`);
  }
  assert.ok(seen.size >= 10, 'many different destinations');
  // Any straight segment between two inside positions stays inside: test the midpoint.
  const a = geom.pickCircleTarget(entry, inside.x, inside.y, circle, [], 18, false, rng(7));
  const b = geom.pickCircleTarget(entry, a.tx, a.ty, circle, [], 18, false, rng(8));
  const mid = { tx: Math.round((a.tx + b.tx) / 2), ty: Math.round((a.ty + b.ty) / 2) };
  assert.equal(geom.charInsideCircle(entry, mid.tx, mid.ty, circle), true, 'convex disk keeps the straight walk inside');
});

test('tight circles centre the kid or refuse to move; a blocked circle waits instead of crossing the fence', () => {
  const halfDiag = geom.circleHalfDiagonal(entry);
  const start = { x: 300, y: 100 };
  // Just large enough to hold the kid, with less than 12px of wiggle room: walk to the centre.
  const tiny = { cx: 800, cy: 600, r: Math.ceil(halfDiag + 6) };
  const t = geom.pickCircleTarget(entry, start.x, start.y, tiny, [], 18, false, rng(1));
  assert.ok(t);
  const c = geom.charCenterAt(entry, t.tx, t.ty);
  assert.ok(Math.hypot(c.x - tiny.cx, c.y - tiny.cy) <= 2.5, 'aims for the exact circle centre');
  assert.equal(geom.charInsideCircle(entry, t.tx, t.ty, tiny), true);
  // Already at the centre of a tight circle: stay put (null → retry later, no outward walk).
  assert.equal(geom.pickCircleTarget(entry, t.tx, t.ty, tiny, [], 18, false, rng(2)), null);
  // Circle smaller than the character: no target can be fully inside → null.
  const tooSmall = { cx: 800, cy: 600, r: Math.floor(halfDiag - 5) };
  assert.equal(geom.pickCircleTarget(entry, start.x, start.y, tooSmall, [], 18, false, rng(3)), null);
  // A giant sibling blocking the whole inner area means no path is clear → null.
  const circle = { cx: 700, cy: 500, r: 300 };
  const blocker = { x: circle.cx - 500, y: circle.cy - 500, w: 1000, h: 1000 };
  assert.equal(geom.pickCircleTarget(entry, start.x, start.y, circle, [blocker], 18, false, rng(4)), null);
  // A sibling off to the side does not stop the walk.
  const aside = { x: circle.cx + 200, y: circle.cy - 500, w: 100, h: 80 };
  assert.ok(geom.pickCircleTarget(entry, start.x, start.y, circle, [aside], 18, false, rng(5)));
});

test('the in-page fallback and unrelated behaviour are untouched', () => {
  // The native helper only. The web fallback keeps its existing full-window wandering.
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(client.includes('playCircle'), false);
  assert.equal(client.includes('活动圈'), false);
  // The game/visit/roam hooks in main.cjs are still present.
  assert.match(main, /function wanderTick/);
  assert.match(main, /function scheduleVisitChat|function walkToCenter/);
  assert.match(main, /nextWalkAt: Date\.now\(\) \+ 9000 \+ Math\.random\(\) \* 15000/);
});
