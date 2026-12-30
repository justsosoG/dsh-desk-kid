import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';

const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
const draw = readFileSync(new URL('../desktop/area.html', import.meta.url), 'utf8');
const move = readFileSync(new URL('../desktop/area-move.html', import.meta.url), 'utf8');
const ring = readFileSync(new URL('../desktop/area-ring.html', import.meta.url), 'utf8');
const preload = readFileSync(new URL('../desktop/area-preload.cjs', import.meta.url), 'utf8');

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
  grab('charRectAt'), grab('rectsOverlap'), grab('pathIsClear'), grab('cross2'), grab('pointOnSegment'),
  grab('segmentsIntersect'), grab('polygonArea'), grab('polygonBBox'), grab('polygonSimple'),
  grab('segmentIntersectsRect'), grab('rectInsidePolygon'), grab('pointInPolygon'), grab('charCenterAt'),
  grab('charInsideArea'), grab('pathInsideArea'), grab('pickAreaTarget'), grab('shapeFitsCharacter'),
  grab('pointSegmentDistance'), grab('simplifyPath'), grab('cleanPolygon'), grab('circleToPolygon'),
  'return { charRectAt, pathIsClear, polygonArea, polygonBBox, polygonSimple, rectInsidePolygon, pointInPolygon, charRectAt, charCenterAt, charInsideArea, pathInsideArea, pickAreaTarget, shapeFitsCharacter, simplifyPath, cleanPolygon, circleToPolygon };',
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
// A concave L-shaped region: top bar (x 0..600, y 0..220) + left arm (x 0..300, y 220..600).
const L = [{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 220 }, { x: 300, y: 220 }, { x: 300, y: 600 }, { x: 0, y: 600 }];

test('the play area is entered from the right-click menu with draw / move / redraw / delete', () => {
  assert.match(main, /if \(playArea\) template\.push\(\{ label: '移动活动范围…', click: \(\) => openAreaPicker\(entry, 'move'\) \}\);/);
  assert.match(main, /label: playArea \? '重画活动范围…' : '画活动范围…'/);
  assert.match(main, /click: \(\) => openAreaPicker\(entry\)/);
  assert.match(main, /label: '删除活动范围', click: \(\) => clearPlayArea\(entry\)/);
  // Region files: freehand draw overlay, move/delete overlay, hover outline, shared preload.
  for (const f of ['desktop/area.html', 'desktop/area-move.html', 'desktop/area-ring.html', 'desktop/area-preload.cjs']) {
    assert.ok(existsSync(new URL('../' + f, import.meta.url)), `${f} exists`);
  }
  for (const old of ['desktop/circle.html', 'desktop/circle-ring.html', 'desktop/circle-preload.cjs']) {
    assert.equal(existsSync(new URL('../' + old, import.meta.url)), false, `${old} was replaced`);
  }
  assert.match(preload, /exposeInMainWorld\('areaBridge'/);
  for (const fn of ['save', 'moveTo', 'remove', 'cancel', 'onError', 'onInit', 'onRing']) assert.match(preload, new RegExp(`${fn}\\(`));
  // Drawing is freehand (polygon points), not a circle.
  assert.match(draw, /画一个活动范围/);
  assert.match(draw, /按住鼠标在桌面上画一圈，松开自动闭合 · Esc 取消/);
  assert.match(draw, /bridge\.save\(\{ points: points \}\)/);
  assert.match(draw, /points\.push\(\{ x: x, y: y \}\)/);
  assert.match(draw, /bridge\.onError\(function \(message\)/);
  assert.match(draw, /ev\.key === 'Escape'/);
  assert.match(draw, /<polygon id="old"|<polyline id="live"/);
  // Move overlay drags the whole shape and can delete it.
  assert.match(move, /移动活动范围/);
  assert.match(move, /按住区域内部拖动 · 松开保存 · Esc 取消/);
  assert.match(move, /bridge\.moveTo\(\{ dx: dx, dy: dy \}\)/);
  assert.match(move, /delBtn\.addEventListener\('click', function \(\) \{ bridge\.remove\(\); \}\)/);
  assert.match(move, /ev\.key === 'Delete' \|\| ev\.key === 'Backspace'/);
  assert.match(move, /<button id="deleteBtn" type="button">删除活动范围<\/button>/);
  // Outline is a polygon and is updated through the preload channel.
  assert.match(ring, /<polygon id="poly" points="">/);
  assert.match(ring, /bridge\.onRing/);
  assert.match(ring, /stroke-dasharray: 7 6/);
});

test('the region is persisted, migrates the old circle file, and auto-walks are fenced for the local kid and guests alike', () => {
  assert.match(main, /const AREA_FILE = POSITION_FILE \? path\.join\(path\.dirname\(POSITION_FILE\), 'play-area\.json'\) : '';/);
  assert.match(main, /const LEGACY_CIRCLE_FILE = POSITION_FILE \? path\.join\(path\.dirname\(POSITION_FILE\), 'play-circle\.json'\) : '';/);
  assert.match(main, /function loadPlayArea\(\)/);
  assert.match(main, /function savePlayArea\(\)/);
  assert.match(main, /circleToPolygon\(Math\.round\(Number\(c\.cx\)\), Math\.round\(Number\(c\.cy\)\), Math\.round\(Number\(c\.r\)\), 48\)/);
  assert.match(main, /loadPlayArea\(\);\n  syncPlayAreaRing\(\);/);
  // Auto-walk target selection uses the polygon for every kid on this desktop.
  assert.match(main, /const region = playArea;/);
  assert.match(main, /target = pickAreaTarget\(entry, x, y, region\.points, polygonBBox\(region\.points\), others, margin, stacked\);/);
  // Guests are no longer excluded from the fence, nudging, dragging back, or the drawing overlay.
  assert.equal(/const region = playArea[^;]*guest/.test(main), false);
  assert.match(main, /function nudgePets\(delay = 900\) \{\n  for \(const e of windows\.values\(\)\) \{\n    if \(!e\.pet \|\| e\.win\.isDestroyed\(\)\) continue;/);
  assert.equal(/function nudgePets[\s\S]{0,200}pet\.guest/.test(main), false);
  assert.match(main, /if \(playArea && entry\.pet\) \{\n    try \{\n      const \[px, py\] = entry\.win\.getPosition\(\);/);
  // A newly created kid (guest arriving / area moved) starts inside the area when there is room.
  assert.match(main, /if \(playArea && !charInsideArea\(entry, pos\.x, pos\.y, playArea\.points\)\) \{/);
  assert.match(main, /const target = pickAreaTarget\(entry, pos\.x, pos\.y, playArea\.points, polygonBBox\(playArea\.points\), others, margin, false\);/);
  assert.match(main, /entry\.nextWalkAt = Date\.now\(\) \+ 1200 \+ Math\.random\(\) \* 1200;/);
  assert.match(main, /nudgePets\(700\);/);
  assert.match(main, /nudgePets\(1000\);/);
  assert.match(main, /if \(playArea\) nudgePets\(1800\);/);
  assert.match(main, /if \(areaPicker && !areaPicker\.isDestroyed\(\)\) return false;/);
  // Manual drag outside → next automatic walk goes back inside.
  assert.match(main, /if \(!charInsideArea\(entry, px, py, playArea\.points\)\) entry\.nextWalkAt = Date\.now\(\) \+ 1200;/);
  // Save validates freehand shape: simplify, simple polygon, whole character fits.
  assert.match(main, /const local = cleanPolygon\(simplifyPath\(raw, 2\.5\)/);
  assert.match(main, /if \(!polygonSimple\(local\) \|\| polygonArea\(local\) < 100\)/);
  assert.match(main, /if \(!shapeFitsCharacter\(entry, global\)\) \{ reject\(/);
  assert.match(main, /event\.sender\.send\('area:error', message\)/);
  assert.match(main, /ipcMain\.on\('area:move-save'/);
  assert.match(main, /ipcMain\.on\('area:remove'/);
  assert.match(main, /playArea = \{ points: playArea\.points\.map\(\(p\) => \(\{ x: Math\.round\(p\.x \+ moveX\)/);
  // Existing walk code remains for no-area mode; the web fallback has no play area.
  assert.match(main, /if \(!pathIsClear\(entry, x, y, tx, ty, others, margin, stacked\)\) continue;/);
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(client.includes('playArea'), false);
  assert.equal(client.includes('活动范围'), false);
});

test('hover-to-reveal: the outline window starts hidden and is only shown while the cursor is on a kid', () => {
  assert.match(main, /function cursorOverPet\(cursor\)/);
  assert.equal(/function cursorOverPet[\s\S]{0,220}pet\.guest/.test(main), false);
  assert.match(main, /const areaOverlayOpen = Boolean\(areaPicker && !areaPicker\.isDestroyed\(\)\);|const overlayOpen = Boolean\(areaPicker && !areaPicker\.isDestroyed\(\)\);/);
  assert.match(main, /areaRingHovered = Boolean\(playArea && !overlayOpen && cursorOverPet\(cursor\)\);/);
  assert.match(main, /if \(areaRingHovered\) revealPlayAreaRing\(\);\n  else scheduleHidePlayAreaRing\(\);/);
  assert.match(main, /function revealPlayAreaRing\(\)/);
  assert.match(main, /function scheduleHidePlayAreaRing\(\)/);
  assert.match(main, /setTimeout\(\(\) => \{\n    areaRingHideTimer = null;\n    if \(areaRingHovered\) return;/);
  assert.match(main, /areaRingHideTimer\.unref\?\.\(\)/);
  assert.match(main, /function hidePlayAreaRingNow\(\)/);
  assert.match(main, /hidePlayAreaRingNow\(\);\n  const picker = new BrowserWindow\(/);
  assert.match(main, /hidePlayAreaRingNow\(\);\n  if \(!areaRing \|\| areaRing\.isDestroyed\(\)\) \{/);
  // The ring is created with show:false and never auto-shown at did-finish-load; it only sends its polygon.
  assert.match(main, /\n      show: false,\n      frame: false,\n      transparent: true,/);
  assert.match(main, /ring\.webContents\.once\('did-finish-load', \(\) => \{\n      if \(!ring\.isDestroyed\(\)\) \{ try \{ ring\.webContents\.send\('area:ring', areaRingPayload\(\)\); \} catch \{ \/\* ignore \*\/ \} \}\n    \}\);/);
  assert.equal(/ring\.webContents\.once\('did-finish-load',[\s\S]{0,200}showInactive/.test(main), false);
  // Outline window is click-through, not focusable, and revealed with showInactive.
  assert.match(main, /ring\.setIgnoreMouseEvents\(true, \{ forward: true \}\)/);
  assert.match(main, /focusable: false/);
  assert.match(main, /try \{ areaRing\.showInactive\(\); \} catch/);
});

test('geometry: arbitrary concave regions, whole-character containment, freehand simplification', () => {
  // Self-intersection detection
  assert.equal(geom.polygonSimple(L), true);
  const bowtie = [{ x: 0, y: 0 }, { x: 400, y: 400 }, { x: 400, y: 0 }, { x: 0, y: 400 }];
  assert.equal(geom.polygonSimple(bowtie), false);
  assert.ok(geom.polygonArea(L) > 200000);
  // Whole-character containment: left arm and top bar fit, the notch does not.
  const insideLeftArm = { x: -100, y: -268 }; // char rect at (50, 50)
  assert.equal(geom.charInsideArea(entry, insideLeftArm.x, insideLeftArm.y, L), true);
  const inTopBar = { x: 400 - 150, y: 10 - 318 }; // rect x 400..562, y 10..214
  assert.equal(geom.charInsideArea(entry, inTopBar.x, inTopBar.y, L), true);
  const acrossNotch = { x: 380 - 150, y: 50 - 318 }; // rect x 380..542, y 50..254 → crosses the notch
  assert.equal(geom.charInsideArea(entry, acrossNotch.x, acrossNotch.y, L), false);
  // A curved arbitrary shape (circle converted to polygon) fits.
  const disc = geom.circleToPolygon(700, 500, 300, 48);
  assert.equal(geom.polygonSimple(disc), true);
  assert.ok(Math.abs(geom.polygonArea(disc) - Math.PI * 300 * 300) / (Math.PI * 300 * 300) < 0.01);
  // Simplification keeps corners and endpoints while dropping noise.
  const noisy = [];
  for (let i = 0; i <= 40; i++) noisy.push({ x: i * 5, y: (i % 2 ? 0.8 : -0.8) });
  const simplified = geom.simplifyPath(noisy, 2.5);
  assert.ok(simplified.length < noisy.length / 4);
  assert.deepEqual(simplified[0], noisy[0]);
  assert.deepEqual(simplified[simplified.length - 1], noisy[noisy.length - 1]);
});

test('target selection inside L-shaped regions: whole kid inside, path stays inside, notch avoided, outside returns home', () => {
  const bbox = geom.polygonBBox(L);
  const insideStart = { x: -100, y: -268 }; // char rect at (50,50)
  assert.equal(geom.charInsideArea(entry, insideStart.x, insideStart.y, L), true);
  const startCenter = geom.charCenterAt(entry, insideStart.x, insideStart.y);
  let found = 0;
  const unique = new Set();
  for (let seed = 1; seed <= 80; seed++) {
    const t = geom.pickAreaTarget(entry, insideStart.x, insideStart.y, L, bbox, [], 18, false, rng(seed));
    assert.ok(t, `seed ${seed} finds a target in the L-shaped region`);
    found++;
    const r = geom.charRectAt(entry, t.tx, t.ty);
    assert.equal(geom.rectInsidePolygon(L, r.x, r.y, r.w, r.h), true, 'whole character inside the region');
    assert.equal(geom.pathInsideArea(entry, insideStart.x, insideStart.y, t.tx, t.ty, L), true, 'straight walk does not cross the concave notch');
    const c = geom.charCenterAt(entry, t.tx, t.ty);
    assert.ok(Math.hypot(c.x - startCenter.x, c.y - startCenter.y) > 1, 'moves away from the old spot');
    unique.add(`${t.tx},${t.ty}`);
  }
  assert.equal(found, 80);
  assert.ok(unique.size >= 15, 'targets vary');
  // Starting outside: destination is inside the region (the walk returns her home).
  const outside = { x: 700, y: 300 }; // char rect x 850..1012, y 618..822, outside L
  assert.equal(geom.charInsideArea(entry, outside.x, outside.y, L), false);
  const back = geom.pickAreaTarget(entry, outside.x, outside.y, L, bbox, [], 18, false, rng(99));
  assert.ok(back);
  assert.equal(geom.charInsideArea(entry, back.tx, back.ty, L), true);
  // Shape too small for the kid: no valid target; fitting check reports false.
  const tiny = [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 120 }, { x: 0, y: 120 }];
  assert.equal(geom.shapeFitsCharacter(entry, tiny), false);
  assert.equal(geom.pickAreaTarget(entry, insideStart.x, insideStart.y, tiny, geom.polygonBBox(tiny), [], 18, false, rng(1)), null);
  assert.equal(geom.shapeFitsCharacter(entry, L), true);
  // Completely blocked region: no clear path → null, so a kid already inside waits instead of pushing through.
  const blocker = { x: -1000, y: -1000, w: 3000, h: 3000 };
  assert.equal(geom.pickAreaTarget(entry, insideStart.x, insideStart.y, L, bbox, [blocker], 18, false, rng(2)), null);
});

test('narrow areas and multiple guests: deterministic fallback keeps every kid inside the region', () => {
  const bbox = geom.polygonBBox(L);
  const blocker = { x: -1000, y: -1000, w: 3000, h: 3000 };
  // A narrow vertical corridor with very few whole-character spots. A constant "random"
  // reproduces the case where random sampling misses them.
  const narrow = [{ x: 0, y: 0 }, { x: 220, y: 0 }, { x: 220, y: 900 }, { x: 0, y: 900 }];
  const nbbox = geom.polygonBBox(narrow);
  const constant = () => 0.999999;
  assert.equal(geom.shapeFitsCharacter(entry, narrow), true);
  const insideNarrow = { x: -140, y: -200 }; // char rect 10..172 × 118..322
  assert.equal(geom.charInsideArea(entry, insideNarrow.x, insideNarrow.y, narrow), true);
  const localTarget = geom.pickAreaTarget(entry, insideNarrow.x, insideNarrow.y, narrow, nbbox, [], 18, false, constant);
  assert.ok(localTarget, 'inside kid still finds a valid spot via the grid fallback');
  assert.equal(geom.charInsideArea(entry, localTarget.tx, localTarget.ty, narrow), true);
  // Outside kid (e.g. a guest created elsewhere): must still get an in-area target.
  const outside = { x: 800, y: 300 };
  assert.equal(geom.charInsideArea(entry, outside.x, outside.y, narrow), false);
  const inTarget = geom.pickAreaTarget(entry, outside.x, outside.y, narrow, nbbox, [], 18, false, constant);
  assert.ok(inTarget, 'outside kid finds an in-area target');
  assert.equal(geom.charInsideArea(entry, inTarget.tx, inTarget.ty, narrow), true);
  // Multiple guests arriving while other kids block every spot: they may overlap for a
  // moment, but all of them must still be brought inside the fence rather than left outside.
  const guestStarts = [{ x: 500, y: 200 }, { x: 520, y: 500 }, { x: 540, y: 800 }];
  for (const start of guestStarts) {
    assert.equal(geom.charInsideArea(entry, start.x, start.y, L), false);
    const t = geom.pickAreaTarget(entry, start.x, start.y, L, bbox, [blocker], 18, false, constant);
    assert.ok(t, 'crowded/blocked area still yields an in-area target for an outside guest');
    assert.equal(geom.charInsideArea(entry, t.tx, t.ty, L), true);
    assert.equal(geom.pathIsClear(entry, start.x, start.y, t.tx, t.ty, [blocker], 18, false), false, 'the fallback is the overlap-allowed path');
  }
  // No legal character spot at all (tiny region): there is nowhere to move inside.
  const tiny = [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 120 }, { x: 0, y: 120 }];
  assert.equal(geom.pickAreaTarget(entry, 500, 300, tiny, geom.polygonBBox(tiny), [], 18, false, rng(3)), null);
});
