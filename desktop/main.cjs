'use strict';
/**
 * Minimal Electron desktop helper for dsh-desk-kid.
 * One transparent, always-on-top, click-through-with-hit-test window per pet
 * (local pet + visiting guests). Windows can be dragged across the whole
 * desktop and remember their positions. It only renders/idles and polls the
 * host's authenticated local display endpoint over loopback.
 */
const { app, BrowserWindow, ipcMain, screen, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const LOCAL_URL = process.env.DSH_DESK_KID_LOCAL_URL || '';
const LOCAL_TOKEN = process.env.DSH_DESK_KID_LOCAL_TOKEN || '';
const POSITION_FILE = process.env.DSH_DESK_KID_WINDOW_FILE || '';
const LOG_FILE = process.env.DSH_DESK_KID_HELPER_LOG || '';
const AREA_FILE = POSITION_FILE ? path.join(path.dirname(POSITION_FILE), 'play-area.json') : '';
const LEGACY_CIRCLE_FILE = POSITION_FILE ? path.join(path.dirname(POSITION_FILE), 'play-circle.json') : '';
const ACTIONS_DIR = path.join(__dirname, '..', 'assets', 'actions');
let ACTIONS = null;
try {
  ACTIONS = JSON.parse(fs.readFileSync(path.join(ACTIONS_DIR, 'index.json'), 'utf8'));
} catch {
  ACTIONS = null;
}
const VIDEO_BASE = pathToFileURL(ACTIONS_DIR).href;
// One file:// base per character pack (see lib/characters.js). A visiting kid renders
// from its own pack, so the helper needs all of them, not just the local default.
// One file:// base per character pack (only the original ships today; an extra pack
// only needs an entry here once it exists on disk — see lib/characters.js).
const VIDEO_BASES = { whale: VIDEO_BASE };
const FOOD_ITEMS = [
  ['fish', '🐟 小鱼干'], ['rice', '🍚 白米饭'], ['hotpot', '🍲 火锅'], ['crab', '🦀 大闸蟹'],
  ['icecream', '🍦 冰淇淋'], ['candied', '🍡 糖葫芦'], ['watermelon', '🍉 西瓜'], ['noodles', '🍜 长寿面'],
];
const GIFT_ITEMS = [
  ['tea', '🧋 奶茶'], ['fish', '🐟 小鱼干'], ['flower', '🌸 小红花'], ['grill', '🍢 烤鱼'], ['cheer', '✨ 夸夸'],
];
const GAME_ITEMS = [['rock', '✊ 石头'], ['scissors', '✌️ 剪刀'], ['paper', '✋ 布']];

/** Token-guarded loopback call back into the DSH host for desktop-menu actions. */
async function localAction(path, body) {
  const res = await fetch(`${LOCAL_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-dsh-desk-kid-token': LOCAL_TOKEN },
    body: JSON.stringify(body || {}),
  });
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (!res.ok) return { ok: false, reason: `http-${res.status}` };
  return json || { ok: false, reason: 'empty-response' };
}

const W = 462;
// The window is 380 + HEAD tall: the top HEAD pixels are a dedicated speech-bubble
// strip, so a 5-line bubble no longer ends up behind the kid's head (the old
// 462x380 window only had 96px above the clip). The clip itself is drawn HEAD lower.
const HEAD = 180;
const H = 380 + HEAD;
const PET_SIZE_MIN = 260;
const PET_SIZE_MAX = 720;
const AREA_PAD = 10; // transparent margin around the outline window (px)
// Visual character bbox inside the window (video top 96 + HEAD, original alpha bbox
// normalized 0.333..0.667 x, 0.175..0.925 y).
const CHAR_BOX = { x: 150, y: 138, w: 162, h: 204 };
const CHAR_TOP = CHAR_BOX.y + HEAD;
const DEFAULT_HITS = [{ x: CHAR_BOX.x, y: CHAR_TOP, w: CHAR_BOX.w, h: CHAR_BOX.h }];
// Geometry the renderer needs to compute the click-through hit boxes from the stage.
const LAYOUT = { w: W, h: H, head: HEAD, charX: CHAR_BOX.x, charY: CHAR_TOP, charW: CHAR_BOX.w, charH: CHAR_BOX.h };
const LAYOUT_VERSION = 2; // bump when HEAD changes: saved positions refer to the old origin

function clampPetSize(size) {
  const n = Math.round(Number(size) || W);
  return Math.min(PET_SIZE_MAX, Math.max(PET_SIZE_MIN, n));
}

const windows = new Map(); // petId -> { win, hits, ignoring, dragging, dx, dy, bubbles }
const positions = {};
let consecutiveFailures = 0;
let pollTimer = null;
let cursorTimer = null;
let wanderTimer = null;
let pendingState = null;
let latestState = null;
let lastWorkState = '';
let playArea = null; // { points: [{x,y}] } in desktop coordinates; constrains every kid's auto-walks (local + guests)
let areaPicker = null; // full-screen draw/move overlay window
let areaPickerContext = null; // { area, mode, entry } while the overlay is open
let areaRing = null; // click-through outline window (hidden until the cursor is over the kid)
let areaRingShown = false;
let areaRingHovered = false;
let areaRingHideTimer = null;
let lastForcedActionId = ''; // chat-requested one-shot animation (feed / rest) already delivered

function log(line) {
  if (!LOG_FILE) return;
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 200000) fs.writeFileSync(LOG_FILE, '');
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
  } catch { /* logging must never break the pet */ }
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
}

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.setName('dsh-desk-kid-desktop');
if (app.dock) {
  try { app.dock.hide(); } catch { /* ignore */ }
}

function loadPositions() {
  try {
    if (!POSITION_FILE || !fs.existsSync(POSITION_FILE)) return;
    const parsed = JSON.parse(fs.readFileSync(POSITION_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      const lay = parsed.__layout === LAYOUT_VERSION ? LAYOUT_VERSION : 1;
      for (const [id, pos] of Object.entries(parsed)) {
        if (id === '__layout') continue;
        if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) positions[id] = { x: pos.x, y: pos.y, lay };
      }
    }
  } catch { /* ignore corrupt position file */ }
}

function savePositions() {
  if (!POSITION_FILE) return;
  try {
    fs.mkdirSync(path.dirname(POSITION_FILE), { recursive: true });
    const tmp = `${POSITION_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ __layout: LAYOUT_VERSION, ...positions }, null, 2), 'utf8');
    fs.renameSync(tmp, POSITION_FILE);
  } catch { /* ignore */ }
}

function primaryWorkArea() {
  return screen.getPrimaryDisplay().workArea;
}

function defaultPosition(index, width = W) {
  const a = primaryWorkArea();
  // Original dsh-pet default: top-right, marginX 24, marginY 100 — but the extra
  // bubble strip sits above the kid, so lift the window by the same amount.
  const scale = width / W;
  return { x: Math.round(a.x + a.width - width - 24 - index * 190), y: Math.round(a.y + 100 - HEAD * scale) };
}

function clampToScreen(x, y, cursorPoint, width = W, height = H) {
  const displays = screen.getAllDisplays();
  const target = cursorPoint ? screen.getDisplayNearestPoint(cursorPoint) : (displays.find((d) => x + width / 2 >= d.workArea.x && x + width / 2 <= d.workArea.x + d.workArea.width && y + height / 2 >= d.workArea.y && y + height / 2 <= d.workArea.y + d.workArea.height) || screen.getPrimaryDisplay());
  const a = target.workArea;
  // Transparent pixels at the sides may hang off-screen; keep the visible character + bubble inside the work area.
  const minX = a.x - width * (150 / W);
  const maxX = a.x + a.width - width * (308 / W);
  const minY = a.y;
  const maxY = a.y + a.height - height;
  return { x: Math.round(Math.min(maxX, Math.max(minX, x))), y: Math.round(Math.min(maxY, Math.max(minY, y))) };
}

function displayOf(entry, x, y) {
  return screen.getDisplayNearestPoint({ x: Math.round(x + entry.width / 2), y: Math.round(y + entry.height / 2) });
}

/** Screen rect of the visible character of a pet window whose top-left is (x, y). */
function charRectAt(entry, x, y) {
  const s = entry.width / W;
  return { x: x + CHAR_BOX.x * s, y: y + CHAR_TOP * s, w: CHAR_BOX.w * s, h: CHAR_BOX.h * s };
}

function rectsOverlap(a, b, margin) {
  return a.x < b.x + b.w + margin && a.x + a.w + margin > b.x && a.y < b.y + b.h + margin && a.y + a.h + margin > b.y;
}

/**
 * Character rects of the other kids on screen: where they stand now and, if they are
 * walking, where they are heading (so two kids never walk into the same spot).
 */
function otherCharRects(entry) {
  const out = [];
  for (const e of windows.values()) {
    if (e === entry || e.win.isDestroyed()) continue;
    try {
      const [x, y] = e.win.getPosition();
      out.push(charRectAt(e, x, y));
      if (e.walk) out.push(charRectAt(e, e.walk.targetX, e.walk.targetY));
    } catch { /* window gone */ }
  }
  return out;
}

/**
 * True when a straight walk would bump into (or cross) another kid. When `escape`
 * is set the kid is already standing on someone (a guest landed nearby, or the parent
 * dragged one onto the other): that particular kid may stay overlapped while the pet
 * walks out, but the destination still has to be clear of everyone.
 */
function pathIsClear(entry, fromX, fromY, toX, toY, others, margin, escape) {
  const dist = Math.hypot(toX - fromX, toY - fromY);
  const steps = Math.max(4, Math.ceil(dist / 28));
  const startRect = charRectAt(entry, fromX, fromY);
  const escaped = escape ? others.filter((o) => rectsOverlap(startRect, o, 0)) : [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = charRectAt(entry, Math.round(fromX + (toX - fromX) * t), Math.round(fromY + (toY - fromY) * t));
    const blocking = i === steps ? others : others.filter((o) => !escaped.includes(o));
    for (const o of blocking) if (rectsOverlap(r, o, margin)) return false;
  }
  return true;
}

// ---- play area: a hand-drawn fence for automatic wandering --------------------
// The region is a simple closed polygon in desktop (DIP) coordinates, drawn freehand
// from the local kid's right-click menu. It constrains EVERY kid on this desktop when
// they auto-walk — our own kid and visiting guests alike. Manual drags and the local
// kid's departure walk stay unrestricted. If a kid is outside (dragged out, or a new
// shape/guest arrived elsewhere), the next automatic walk heads back inside.

function pointInPolygon(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x; const yi = pts[i].y; const xj = pts[j].x; const yj = pts[j].y;
    const hit = ((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi);
    if (hit) inside = !inside;
  }
  return inside;
}

function cross2(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function pointOnSegment(p, a, b) {
  return Math.min(a.x, b.x) - 1e-9 <= p.x && p.x <= Math.max(a.x, b.x) + 1e-9
    && Math.min(a.y, b.y) - 1e-9 <= p.y && p.y <= Math.max(a.y, b.y) + 1e-9
    && Math.abs(cross2(a, b, p)) <= 1e-7;
}

/** Closed segments intersect (including touching/collinear overlap). */
function segmentsIntersect(a, b, c, d) {
  const d1 = cross2(c, d, a); const d2 = cross2(c, d, b);
  const d3 = cross2(a, b, c); const d4 = cross2(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  if (Math.abs(d1) < 1e-9 && pointOnSegment(a, c, d)) return true;
  if (Math.abs(d2) < 1e-9 && pointOnSegment(b, c, d)) return true;
  if (Math.abs(d3) < 1e-9 && pointOnSegment(c, a, b)) return true;
  if (Math.abs(d4) < 1e-9 && pointOnSegment(d, a, b)) return true;
  return false;
}

function polygonArea(pts) {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  return Math.abs(s) / 2;
}

function polygonBBox(pts) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const p of pts) { if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; }
  return { minX, minY, maxX, maxY };
}

/** A polygon with no self-intersections or self-touching edges (adjacent edges may share a vertex). */
function polygonSimple(pts) {
  const n = pts.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = pts[i]; const b = pts[(i + 1) % n];
    if (a.x === b.x && a.y === b.y) return false;
    for (let j = i + 1; j < n; j++) {
      if (j === i || j === (i + 1) % n || i === (j + 1) % n) continue; // adjacent edges share a vertex
      if (segmentsIntersect(a, b, pts[j], pts[(j + 1) % n])) return false;
    }
  }
  return true;
}

function segmentIntersectsRect(a, b, x, y, w, h) {
  const inside = (p) => p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h;
  if (inside(a) || inside(b)) return true;
  const c1 = { x, y }; const c2 = { x: x + w, y }; const c3 = { x: x + w, y: y + h }; const c4 = { x, y: y + h };
  return segmentsIntersect(a, b, c1, c2) || segmentsIntersect(a, b, c2, c3) || segmentsIntersect(a, b, c3, c4) || segmentsIntersect(a, b, c4, c1);
}

/** True when the whole rectangle lies inside the polygon (corners in, no boundary crossing it). */
function rectInsidePolygon(pts, x, y, w, h) {
  if (w <= 0 || h <= 0) return false;
  if (!pointInPolygon(x, y, pts) || !pointInPolygon(x + w, y, pts) || !pointInPolygon(x + w, y + h, pts) || !pointInPolygon(x, y + h, pts)) return false;
  for (let i = 0; i < pts.length; i++) {
    if (segmentIntersectsRect(pts[i], pts[(i + 1) % pts.length], x, y, w, h)) return false;
  }
  return true;
}

function charCenterAt(entry, x, y) {
  const r = charRectAt(entry, x, y);
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

function charInsideArea(entry, x, y, pts) {
  const r = charRectAt(entry, x, y);
  return rectInsidePolygon(pts, r.x, r.y, r.w, r.h);
}

/** Straight walk inside the region: the whole character must stay inside at every step. */
function pathInsideArea(entry, fromX, fromY, toX, toY, pts) {
  const dist = Math.hypot(toX - fromX, toY - fromY);
  const steps = Math.max(4, Math.ceil(dist / 24));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = charRectAt(entry, Math.round(fromX + (toX - fromX) * t), Math.round(fromY + (toY - fromY) * t));
    if (!rectInsidePolygon(pts, r.x, r.y, r.w, r.h)) return false;
  }
  return true;
}

/**
 * Pick a walk destination for the kid inside an arbitrary region. The whole character
 * box must fit inside the polygon, and when the kid starts inside, every sampled point
 * of the straight path must stay inside too (concave shapes can have an outside notch
 * between two inside spots). If the kid is outside, only the destination is required
 * inside, so the next automatic walk brings her home. Returns {tx, ty} or null.
 */
function pickAreaTarget(entry, x, y, pts, bbox, others, margin, stacked, random = Math.random) {
  const r0 = charRectAt(entry, 0, 0);
  const scale = entry.width / W;
  const offX = (CHAR_BOX.x + CHAR_BOX.w / 2) * scale;
  const offY = (CHAR_TOP + CHAR_BOX.h / 2) * scale;
  const start = charCenterAt(entry, x, y);
  const startInside = charInsideArea(entry, x, y, pts);
  const minCx = bbox.minX + r0.w / 2; const maxCx = bbox.maxX - r0.w / 2;
  const minCy = bbox.minY + r0.h / 2; const maxCy = bbox.maxY - r0.h / 2;
  if (maxCx <= minCx || maxCy <= minCy) return null;
  const toWindow = (cx, cy) => ({ tx: Math.round(cx - offX), ty: Math.round(cy - offY) });
  const minMove = Math.min(100, Math.max(24, Math.min(r0.w, r0.h) * 0.25));
  const ok = (t, checkPath) => {
    const r = charRectAt(entry, t.tx, t.ty);
    if (!rectInsidePolygon(pts, r.x, r.y, r.w, r.h)) return false;
    if (checkPath && !pathInsideArea(entry, x, y, t.tx, t.ty, pts)) return false;
    return pathIsClear(entry, x, y, t.tx, t.ty, others, margin, stacked);
  };
  for (let attempt = 0; attempt < 56; attempt++) {
    const cx = minCx + random() * (maxCx - minCx);
    const cy = minCy + random() * (maxCy - minCy);
    if (Math.hypot(cx - start.x, cy - start.y) < minMove) continue;
    const t = toWindow(cx, cy);
    if (ok(t, startInside)) return t;
  }
  // Deterministic grid over the region: random sampling can miss the few valid spots in a
  // narrow / concave hand-drawn shape, which used to leave a kid (often a guest) outside.
  const gridTargets = () => {
    const out = [];
    const step = Math.max(12, Math.round(Math.min(r0.w, r0.h) / 5));
    for (let cy = minCy; cy <= maxCy + 0.001; cy += step) {
      for (let cx = minCx; cx <= maxCx + 0.001; cx += step) {
        const t = toWindow(cx, cy);
        const r = charRectAt(entry, t.tx, t.ty);
        if (rectInsidePolygon(pts, r.x, r.y, r.w, r.h)) out.push(t);
      }
    }
    return out;
  };
  if (startInside) {
    // Concave / narrow region: try short hops around the current spot before giving up.
    for (const dist of [minMove, minMove * 0.55, minMove * 1.6]) {
      for (let k = 0; k < 12; k++) {
        const ang = (k / 12) * Math.PI * 2 + random() * 0.2;
        const t = toWindow(start.x + Math.cos(ang) * dist, start.y + Math.sin(ang) * dist);
        if (Math.abs(t.tx - x) < 2 && Math.abs(t.ty - y) < 2) continue;
        if (ok(t, true)) return t;
      }
    }
    // Last resort while already inside: a deterministic clear spot anywhere in the region.
    const grid = gridTargets();
    const offset = grid.length ? Math.floor(random() * grid.length) : 0;
    for (let i = 0; i < grid.length; i++) {
      const t = grid[(offset + i) % grid.length];
      if (Math.abs(t.tx - x) < 2 && Math.abs(t.ty - y) < 2) continue;
      if (pathInsideArea(entry, x, y, t.tx, t.ty, pts) && pathIsClear(entry, x, y, t.tx, t.ty, others, margin, stacked)) return t;
    }
    return null;
  }
  // The kid is currently outside the region: make sure they come back in. Prefer an empty
  // spot; if every in-area spot is taken (very small region / many guests), still choose an
  // in-area spot so nobody is left outside the fence — they can overlap for a moment until
  // space frees up.
  const grid = gridTargets();
  const offset = grid.length ? Math.floor(random() * grid.length) : 0;
  let fallback = null;
  for (let i = 0; i < grid.length; i++) {
    const t = grid[(offset + i) % grid.length];
    if (Math.abs(t.tx - x) < 2 && Math.abs(t.ty - y) < 2) continue;
    if (!fallback) fallback = t;
    if (pathIsClear(entry, x, y, t.tx, t.ty, others, margin, stacked)) return t;
  }
  return fallback;
}

/** Is there anywhere in this region where the whole character fits? Used to validate a new drawing. */
function shapeFitsCharacter(entry, pts) {
  const r0 = charRectAt(entry, 0, 0);
  const bbox = polygonBBox(pts);
  const scale = entry.width / W;
  const offX = (CHAR_BOX.x + CHAR_BOX.w / 2) * scale;
  const offY = (CHAR_TOP + CHAR_BOX.h / 2) * scale;
  if (bbox.maxX - bbox.minX < r0.w || bbox.maxY - bbox.minY < r0.h) return false;
  const step = Math.max(6, Math.round(Math.min(r0.w, r0.h) / 10));
  for (let cy = bbox.minY + r0.h / 2; cy <= bbox.maxY - r0.h / 2 + 0.001; cy += step) {
    for (let cx = bbox.minX + r0.w / 2; cx <= bbox.maxX - r0.w / 2 + 0.001; cx += step) {
      const r = charRectAt(entry, Math.round(cx - offX), Math.round(cy - offY));
      if (rectInsidePolygon(pts, r.x, r.y, r.w, r.h)) return true;
    }
  }
  return false;
}

function pointSegmentDistance(p, a, b) {
  const dx = b.x - a.x; const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (!len2) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** Ramer–Douglas–Peucker: freehand mouse paths are noisy; a few dozen vertices are plenty. */
function simplifyPath(points, epsilon = 2.5) {
  if (!Array.isArray(points) || points.length <= 2) return (points || []).slice();
  const keep = new Array(points.length).fill(false);
  keep[0] = true; keep[points.length - 1] = true;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let maxD = 0; let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = pointSegmentDistance(points[i], points[s], points[e]);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > epsilon && idx >= 0) { keep[idx] = true; stack.push([s, idx], [idx, e]); }
  }
  return points.filter((_, i) => keep[i]);
}

function cleanPolygon(points) {
  const out = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) >= 2) out.push(p);
  }
  if (out.length > 1) {
    const a = out[0]; const b = out[out.length - 1];
    if (Math.hypot(a.x - b.x, a.y - b.y) < 2) out.pop();
  }
  return out;
}

function circleToPolygon(cx, cy, r, n = 48) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push({ x: Math.round(cx + Math.cos(a) * r), y: Math.round(cy + Math.sin(a) * r) });
  }
  return pts;
}

function loadPlayArea() {
  playArea = null;
  try {
    if (AREA_FILE && fs.existsSync(AREA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AREA_FILE, 'utf8'));
      const raw = Array.isArray(parsed && parsed.points) ? parsed.points : [];
      const pts = cleanPolygon(raw.filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))).map((p) => ({ x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) })));
      if (pts.length >= 3 && polygonSimple(pts) && polygonArea(pts) > 100) playArea = { points: pts };
      return;
    }
    // Migrate the 0.7.0 circle file into an equivalent polygon once.
    if (LEGACY_CIRCLE_FILE && fs.existsSync(LEGACY_CIRCLE_FILE)) {
      const c = JSON.parse(fs.readFileSync(LEGACY_CIRCLE_FILE, 'utf8'));
      if (c && [c.cx, c.cy, c.r].every((n) => Number.isFinite(Number(n))) && Number(c.r) >= 40) {
        playArea = { points: circleToPolygon(Math.round(Number(c.cx)), Math.round(Number(c.cy)), Math.round(Number(c.r)), 48) };
        savePlayArea();
        try { fs.unlinkSync(LEGACY_CIRCLE_FILE); } catch { /* ignore */ }
      }
    }
  } catch { /* ignore corrupt area file */ }
}

function savePlayArea() {
  if (!AREA_FILE) return;
  try {
    fs.mkdirSync(path.dirname(AREA_FILE), { recursive: true });
    if (!playArea) {
      if (fs.existsSync(AREA_FILE)) fs.unlinkSync(AREA_FILE);
      return;
    }
    const tmp = `${AREA_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, points: playArea.points }, null, 2), 'utf8');
    fs.renameSync(tmp, AREA_FILE);
  } catch { /* ignore */ }
}

/** Make every kid (local + guests) take a fresh walk soon — after drawing/moving/clearing the area or dragging out. */
function nudgePets(delay = 900) {
  for (const e of windows.values()) {
    if (!e.pet || e.win.isDestroyed()) continue;
    if (e.walk) stopWalk(e, true);
    e.nextWalkAt = Date.now() + delay + Math.random() * 600;
  }
}

// Hover-to-reveal: the ring window exists whenever a region is set, but is only shown
// while the cursor is over any kid (with a short grace period so it doesn't blink).
function hidePlayAreaRingNow() {
  if (areaRingHideTimer) { clearTimeout(areaRingHideTimer); areaRingHideTimer = null; }
  areaRingHovered = false;
  if (areaRing && !areaRing.isDestroyed() && areaRingShown) {
    try { areaRing.hide(); } catch { /* ignore */ }
  }
  areaRingShown = false;
}

function revealPlayAreaRing() {
  if (!playArea || !areaRing || areaRing.isDestroyed()) return;
  if (areaPicker && !areaPicker.isDestroyed()) return;
  if (areaRingHideTimer) { clearTimeout(areaRingHideTimer); areaRingHideTimer = null; }
  if (areaRingShown) return;
  areaRingShown = true;
  try { areaRing.showInactive(); } catch { /* ignore */ }
}

function scheduleHidePlayAreaRing() {
  if (!areaRingShown || areaRingHideTimer) return;
  areaRingHideTimer = setTimeout(() => {
    areaRingHideTimer = null;
    if (areaRingHovered) return;
    if (areaRing && !areaRing.isDestroyed()) { try { areaRing.hide(); } catch { /* ignore */ } }
    areaRingShown = false;
  }, 220);
  areaRingHideTimer.unref?.();
}

/** Cursor over any kid's visible character (local or guest; a little padding makes hovering forgiving). */
function cursorOverPet(cursor) {
  for (const entry of windows.values()) {
    if (!entry.pet || entry.win.isDestroyed()) continue;
    try {
      const [px, py] = entry.win.getPosition();
      const r = charRectAt(entry, px, py);
      if (cursor.x >= r.x - 6 && cursor.x <= r.x + r.w + 6 && cursor.y >= r.y - 6 && cursor.y <= r.y + r.h + 6) return true;
    } catch { /* ignore */ }
  }
  return false;
}

function areaRingPayload() {
  const bbox = polygonBBox(playArea.points);
  return {
    width: Math.ceil(bbox.maxX - bbox.minX) + AREA_PAD * 2,
    height: Math.ceil(bbox.maxY - bbox.minY) + AREA_PAD * 2,
    points: playArea.points.map((p) => ({ x: Math.round(p.x - bbox.minX) + AREA_PAD, y: Math.round(p.y - bbox.minY) + AREA_PAD })),
  };
}

/** Create / update / destroy the click-through outline window. It starts hidden; hover reveals it. */
function syncPlayAreaRing() {
  if (!playArea) {
    hidePlayAreaRingNow();
    if (areaRing && !areaRing.isDestroyed()) { try { areaRing.close(); } catch { /* ignore */ } }
    areaRing = null;
    return;
  }
  const bbox = polygonBBox(playArea.points);
  const width = Math.ceil(bbox.maxX - bbox.minX) + AREA_PAD * 2;
  const height = Math.ceil(bbox.maxY - bbox.minY) + AREA_PAD * 2;
  const bounds = { x: Math.round(bbox.minX) - AREA_PAD, y: Math.round(bbox.minY) - AREA_PAD, width, height };
  hidePlayAreaRingNow();
  if (!areaRing || areaRing.isDestroyed()) {
    const ring = new BrowserWindow({
      ...bounds,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      hasShadow: false,
      focusable: false,
      fullscreenable: false,
      minimizable: false,
      maximizable: false,
      enableLargerThanScreen: false,
      acceptFirstMouse: false,
      webPreferences: {
        preload: path.join(__dirname, 'area-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    });
    areaRing = ring;
    try { ring.setAlwaysOnTop(true, 'floating'); } catch { try { ring.setAlwaysOnTop(true); } catch { /* ignore */ } }
    try { ring.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch { /* ignore */ }
    try { ring.setIgnoreMouseEvents(true, { forward: true }); } catch { try { ring.setIgnoreMouseEvents(true); } catch { /* ignore */ } }
    ring.on('closed', () => { if (areaRing === ring) areaRing = null; });
    ring.webContents.once('did-finish-load', () => {
      if (!ring.isDestroyed()) { try { ring.webContents.send('area:ring', areaRingPayload()); } catch { /* ignore */ } }
    });
    ring.loadFile(path.join(__dirname, 'area-ring.html')).catch(() => {});
  } else {
    try { areaRing.setBounds(bounds); } catch { /* ignore */ }
    try { areaRing.webContents.send('area:ring', areaRingPayload()); } catch { /* ignore */ }
  }
}

function clearPlayArea(notifyEntry) {
  playArea = null;
  savePlayArea();
  syncPlayAreaRing();
  const targets = notifyEntry ? [notifyEntry] : [...windows.values()];
  for (const e of targets) {
    if (e && e.pet && !e.pet.guest && !e.win.isDestroyed()) {
      try { e.win.webContents.send('pet:notice', '活动范围擦掉啦，我又可以到处溜达啦～'); } catch { /* ignore */ }
    }
  }
  nudgePets(1000);
  log('play area cleared');
}

/** Full-screen overlay on the kid's display (draw) or the region's display (move). */
function openAreaPicker(entry, mode = 'draw') {
  if (!entry || entry.win.isDestroyed()) return;
  if (mode === 'move' && !playArea) return;
  if (areaPicker && !areaPicker.isDestroyed()) { try { areaPicker.focus(); } catch { /* ignore */ } return; }
  const moveMode = mode === 'move';
  let display;
  let area;
  if (moveMode) {
    const b = polygonBBox(playArea.points);
    display = screen.getDisplayNearestPoint({ x: Math.round((b.minX + b.maxX) / 2), y: Math.round((b.minY + b.maxY) / 2) });
    area = display.workArea;
  } else {
    let x = 0; let y = 0;
    try { [x, y] = entry.win.getPosition(); } catch { return; }
    display = displayOf(entry, x, y);
    area = display.workArea;
  }
  const localPoints = playArea ? playArea.points.map((p) => ({ x: p.x - area.x, y: p.y - area.y })) : null;
  try {
    for (const e of windows.values()) if (e.walk) stopWalk(e, true);
  } catch { /* ignore */ }
  hidePlayAreaRingNow();
  const picker = new BrowserWindow({
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    focusable: true,
    fullscreenable: false,
    minimizable: false,
    maximizable: false,
    enableLargerThanScreen: false,
    acceptFirstMouse: true,
    webPreferences: {
      preload: path.join(__dirname, 'area-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  areaPicker = picker;
  areaPickerContext = { area, mode: moveMode ? 'move' : 'draw', entry };
  try { picker.setAlwaysOnTop(true, 'screen-saver'); } catch { try { picker.setAlwaysOnTop(true); } catch { /* ignore */ } }
  try { picker.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch { /* ignore */ }
  picker.once('ready-to-show', () => { try { picker.show(); picker.focus(); } catch { /* ignore */ } });
  picker.webContents.once('did-finish-load', () => {
    if (!picker.isDestroyed()) {
      try { picker.webContents.send('area:init', { width: area.width, height: area.height, mode: moveMode ? 'move' : 'draw', points: localPoints }); } catch { /* ignore */ }
    }
  });
  picker.on('closed', () => {
    if (areaPicker === picker) { areaPicker = null; areaPickerContext = null; }
    nudgePets(900);
  });
  picker.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); try { picker.close(); } catch { /* ignore */ } }
  });
  picker.loadFile(path.join(__dirname, moveMode ? 'area-move.html' : 'area.html')).catch(() => {});
  log(`area ${moveMode ? 'move' : 'draw'} overlay opened display=${display.id} area=${area.width}x${area.height}`);
}

ipcMain.on('area:cancel', (event) => {
  if (!areaPicker || areaPicker.isDestroyed() || areaPicker.webContents !== event.sender) return;
  try { areaPicker.close(); } catch { /* ignore */ }
});

ipcMain.on('area:save', (event, payload) => {
  if (!areaPicker || areaPicker.isDestroyed() || areaPicker.webContents !== event.sender || !areaPickerContext || !payload) return;
  const { area, mode, entry } = areaPickerContext;
  if (mode !== 'draw' || !Array.isArray(payload.points)) return;
  const reject = (message) => { try { event.sender.send('area:error', message); } catch { /* ignore */ } };
  if (payload.points.length < 3 || payload.points.length > 4000) { reject('画得太短了：按住鼠标拖一圈，画一个闭合的区域'); return; }
  const raw = payload.points
    .filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
    .map((p) => ({ x: Number(p.x), y: Number(p.y) }));
  if (raw.length < 3) { reject('画得太短了：按住鼠标拖一圈，画一个闭合的区域'); return; }
  const local = cleanPolygon(simplifyPath(raw, 2.5).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })));
  if (local.length < 3) { reject('范围太小了，再画大一点'); return; }
  if (!polygonSimple(local) || polygonArea(local) < 100) { reject('线条交叉了，请重新画一个简单的封闭形状，不要绕回来'); return; }
  const global = cleanPolygon(local.map((p) => ({ x: Math.round(area.x + p.x), y: Math.round(area.y + p.y) })));
  if (global.length < 3 || !polygonSimple(global)) { reject('线条交叉了，请重新画一个简单的封闭形状，不要绕回来'); return; }
  if (!shapeFitsCharacter(entry, global)) { reject('这个范围太小了，装不下整只孩子——再画大一点（或换个更宽敞的地方）'); return; }
  playArea = { points: global };
  savePlayArea();
  try { areaPicker.close(); } catch { /* ignore */ }
  syncPlayAreaRing();
  nudgePets(700);
  for (const e of windows.values()) {
    if (e.pet && !e.pet.guest && !e.win.isDestroyed()) {
      try { e.win.webContents.send('pet:notice', '活动范围画好啦，我以后就在这里面溜达～'); } catch { /* ignore */ }
    }
  }
  log(`play area saved points=${global.length} bbox=${JSON.stringify(polygonBBox(global))}`);
});

ipcMain.on('area:move-save', (event, payload) => {
  if (!areaPicker || areaPicker.isDestroyed() || areaPicker.webContents !== event.sender || !areaPickerContext || !payload || areaPickerContext.mode !== 'move' || !playArea) return;
  const { area } = areaPickerContext;
  const dx = Number(payload.dx); const dy = Number(payload.dy);
  if (![dx, dy].every(Number.isFinite)) return;
  const b = polygonBBox(playArea.points);
  const minDx = area.x - b.minX; const maxDx = area.x + area.width - b.maxX;
  const minDy = area.y - b.minY; const maxDy = area.y + area.height - b.maxY;
  const moveX = Math.round(Math.min(Math.max(dx, Math.min(minDx, maxDx)), Math.max(minDx, maxDx)));
  const moveY = Math.round(Math.min(Math.max(dy, Math.min(minDy, maxDy)), Math.max(minDy, maxDy)));
  playArea = { points: playArea.points.map((p) => ({ x: Math.round(p.x + moveX), y: Math.round(p.y + moveY) })) };
  savePlayArea();
  try { areaPicker.close(); } catch { /* ignore */ }
  syncPlayAreaRing();
  nudgePets(700);
  for (const e of windows.values()) {
    if (e.pet && !e.pet.guest && !e.win.isDestroyed()) {
      try { e.win.webContents.send('pet:notice', '活动范围的新位置记住啦～'); } catch { /* ignore */ }
    }
  }
  log(`play area moved dx=${moveX} dy=${moveY}`);
});

ipcMain.on('area:remove', (event) => {
  if (!areaPicker || areaPicker.isDestroyed() || areaPicker.webContents !== event.sender) return;
  try { areaPicker.close(); } catch { /* ignore */ }
  clearPlayArea();
});

function createPetWindow(pet, index, rawSize) {
  const petSize = clampPetSize(rawSize);
  const scale = petSize / W;
  const winW = Math.round(W * scale);
  const winH = Math.round(H * scale);
  const saved = positions[pet.id];
  let baseX; let baseY;
  if (saved) {
    baseX = saved.x;
    // Positions saved by the older 380-tall layout describe an origin HEAD*scale
    // higher up; shift so the kid stays exactly where the parent left them.
    baseY = saved.lay === LAYOUT_VERSION ? saved.y : saved.y - Math.round(HEAD * scale);
  } else {
    const d = defaultPosition(index, winW);
    baseX = d.x; baseY = d.y;
  }
  let pos = clampToScreen(baseX, baseY, null, winW, winH);
  // Keep a newly created kid (a guest arriving, or the second kid at startup) from
  // landing right on top of someone: slide sideways in character-width steps.
  {
    const existing = [];
    for (const e of windows.values()) {
      if (e.win.isDestroyed()) continue;
      try { const [ex, ey] = e.win.getPosition(); existing.push(charRectAt(e, ex, ey)); } catch { /* ignore */ }
    }
    const rectAt = (px, py) => ({ x: px + CHAR_BOX.x * scale, y: py + CHAR_TOP * scale, w: CHAR_BOX.w * scale, h: CHAR_BOX.h * scale });
    if (existing.some((o) => rectsOverlap(rectAt(pos.x, pos.y), o, 8))) {
      const step = Math.round((CHAR_BOX.w + 28) * scale);
      let free = null;
      for (let k = 1; k <= 6 && !free; k++) {
        for (const dir of [1, -1]) {
          const cand = clampToScreen(pos.x + dir * step * k, pos.y, null, winW, winH);
          if (!existing.some((o) => rectsOverlap(rectAt(cand.x, cand.y), o, 8)) && (cand.x !== pos.x || cand.y !== pos.y)) { free = cand; break; }
        }
      }
      if (free) pos = free;
    }
  }
  positions[pet.id] = { ...pos, lay: LAYOUT_VERSION }; // keep normalized coordinates in sync
  const win = new BrowserWindow({
    width: winW,
    height: winH,
    useContentSize: true,
    x: pos.x,
    y: pos.y,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: true,
    hasShadow: false,
    enableLargerThanScreen: true,
    fullscreenable: false,
    minimizable: false,
    maximizable: false,
    focusable: true,
    acceptFirstMouse: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  const entry = { win, hits: DEFAULT_HITS, ignoring: true, dragging: false, dx: 0, dy: 0, petId: pet.id, pet, petSize, width: winW, height: winH, walk: null, nextWalkAt: Date.now() + 9000 + Math.random() * 15000 };
  windows.set(pet.id, entry);
  // A kid created outside the play area (a guest arriving, the local kid's saved spot
  // now outside a newly drawn region, or after an area move) starts inside when there
  // is room; if the region is full, they walk in on their next automatic walk.
  if (playArea && !charInsideArea(entry, pos.x, pos.y, playArea.points)) {
    try {
      const others = otherCharRects(entry);
      const margin = Math.round(18 * (entry.width / W));
      const target = pickAreaTarget(entry, pos.x, pos.y, playArea.points, polygonBBox(playArea.points), others, margin, false);
      if (target) {
        pos = { x: target.tx, y: target.ty };
        positions[pet.id] = { ...pos, lay: LAYOUT_VERSION };
        try { win.setPosition(pos.x, pos.y); } catch { /* ignore */ }
      } else {
        entry.nextWalkAt = Date.now() + 1200 + Math.random() * 1200;
      }
    } catch { /* fall back to the normal walk schedule */ }
  }
  log(`window created pet=${pet.id} at ${pos.x},${pos.y} size=${winW}x${winH}`);
  try { win.setAlwaysOnTop(true, 'floating'); } catch { win.setAlwaysOnTop(true); }
  try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch { /* ignore */ }
  win.webContents.setBackgroundThrottling(false);
  win.webContents.on('context-menu', (e) => e.preventDefault());
  win.webContents.on('did-finish-load', () => {
    log(`window loaded pet=${pet.id}`);
    win.webContents.send('pet:state', {
      pet,
      bubble: (pendingState && pendingState.bubbles && pendingState.bubbles[pet.id]) || null,
      videoBase: VIDEO_BASE,
      videoBases: VIDEO_BASES,
      manifest: ACTIONS,
      petSize,
      layout: LAYOUT,
      hits: DEFAULT_HITS,
      // The renderer drives work-state animations, night sleep and break reminders from
      // these flags — they must travel with every state message (they used to be omitted,
      // so the kid never followed DSH work). Guests are excluded from the host's work link.
      ...hostFlags(latestState, pet.guest === true),
    });
    if (!win.isDestroyed()) {
      win.showInactive();
      try { win.setIgnoreMouseEvents(true, { forward: true }); } catch { try { win.setIgnoreMouseEvents(true); } catch { /* ignore */ } }
      entry.ignoring = true;
    }
  });
  win.on('closed', () => {
    stopWalk(entry, false);
    if (windows.get(pet.id) === entry) windows.delete(pet.id);
  });
  win.loadFile(path.join(__dirname, 'index.html'), { query: { petId: encodeURIComponent(pet.id) } });
  return entry;
}

function applyPetSize(entry, rawSize) {
  const petSize = clampPetSize(rawSize);
  if (entry.petSize === petSize || entry.win.isDestroyed()) return;
  stopWalk(entry, false);
  const [x, y] = entry.win.getPosition();
  const centerX = x + entry.width / 2;
  const centerY = y + entry.height / 2;
  const scale = petSize / W;
  const winW = Math.round(W * scale);
  const winH = Math.round(H * scale);
  entry.petSize = petSize;
  entry.width = winW;
  entry.height = winH;
  try { entry.win.setContentSize(winW, winH); } catch { /* ignore */ }
  const next = clampToScreen(centerX - winW / 2, centerY - winH / 2, null, winW, winH);
  positions[entry.petId] = { ...next, lay: LAYOUT_VERSION };
  try { entry.win.setPosition(next.x, next.y); } catch { /* ignore */ }
  entry.nextWalkAt = Date.now() + 3000 + Math.random() * 6000;
  savePositions();
  log(`pet size -> ${petSize}px pet=${entry.petId}`);
}

/**
 * DSH-driven flags the renderer needs from every display payload. Only the household's own
 * kid follows the host's DSH work state; a visiting guest is never driven by it (it still
 * gets dnd / night / break-reminder settings so the host's quiet hours still apply).
 */
function hostFlags(state, guest = false) {
  const s = state || {};
  const flags = {
    workState: typeof s.workState === 'string' ? s.workState : 'idle',
    workLinkEnabled: s.workLinkEnabled !== false,
    dndEnabled: s.dndEnabled === true,
    nightSleepEnabled: s.nightSleepEnabled !== false,
    breakReminderMinutes: Number(s.breakReminderMinutes) > 0 ? Number(s.breakReminderMinutes) : 0,
  };
  if (guest) {
    flags.workState = 'idle';
    flags.workLinkEnabled = false;
  }
  return flags;
}

function applyState(state) {
  pendingState = { bubbles: {} };
  const petSize = clampPetSize(state.petSize);
  const pets = [
    ...(state.localPets || []).map((p) => ({ ...p, guest: false })),
    ...(state.guests || []).map((p) => ({ ...p, guest: true })),
  ];
  const ids = new Set(pets.map((p) => p.id));
  for (const [id, entry] of [...windows]) {
    if (!ids.has(id)) {
      try { entry.win.destroy(); } catch { /* ignore */ }
      windows.delete(id);
    }
  }
  pets.forEach((pet, index) => {
    const mine = (state.bubbles || []).filter((b) => b.petId === pet.id && b.expiresAt > Date.now()).sort((a, b) => a.createdAt - b.createdAt);
    const latest = mine.length ? mine[mine.length - 1] : null;
    pendingState.bubbles[pet.id] = latest;
    let entry = windows.get(pet.id);
    if (!entry) entry = createPetWindow(pet, index, petSize);
    else applyPetSize(entry, petSize);
    entry.pet = pet;
    if (entry.win.webContents.isLoading()) return; // did-finish-load sends initial state
    if (!entry.win.isDestroyed()) entry.win.webContents.send('pet:state', { pet, bubble: latest, videoBase: VIDEO_BASE, videoBases: VIDEO_BASES, manifest: ACTIONS, petSize, layout: LAYOUT, hits: DEFAULT_HITS, ...hostFlags(state, pet.guest === true) });
  });
  // One-shot animation requested through chat (feed / rest): play it once per id on the
  // local kid (guests never take the parent's command). The text arrives as a normal bubble.
  const fa = state.forcedAction;
  if (fa && typeof fa === 'object' && fa.id && fa.id !== lastForcedActionId && fa.file) {
    lastForcedActionId = String(fa.id);
    for (const entry of windows.values()) {
      if (!entry.pet || entry.pet.guest || entry.win.isDestroyed()) continue;
      try { entry.win.webContents.send('pet:forced-action', { file: String(fa.file || ''), text: String(fa.text || '') }); } catch { /* ignore */ }
    }
  }
  // Pre-departure ritual: bring the leaving kid to the center of the screen so the
  // goodbye is clearly seen before it vanishes.
  const dep = state.departing;
  for (const e of windows.values()) if (!dep || e.petId !== dep.petId) e.departured = false;
  if (dep && dep.petId) {
    const entry = windows.get(dep.petId);
    if (entry && !entry.departured) { entry.departured = true; walkToCenter(entry); }
  }
}

async function pollHost() {
  try {
    const res = await fetch(`${LOCAL_URL}/local/display`, { headers: { 'x-dsh-desk-kid-token': LOCAL_TOKEN } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const state = await res.json();
    if (!state || state.ok === false) throw new Error('bad display payload');
    consecutiveFailures = 0;
    latestState = state;
    // One line per DSH work-state change: the renderer picks the matching 工作状态 clip
    // from this field (and the flags hostFlags() forwards), so this also makes the link
    // observable in desktop.log.
    if (state.workState !== lastWorkState) {
      lastWorkState = state.workState;
      log(`work state -> ${lastWorkState || 'idle'}`);
    }
    applyState(state);
  } catch (error) {
    consecutiveFailures += 1;
    if (consecutiveFailures === 1) log(`poll failed: ${error && error.message ? error.message : error}`);
    if (consecutiveFailures > 25) {
      log('host unreachable for too long, exiting');
      app.exit(0);
    }
  }
}

function entryOfSender(event) {
  for (const entry of windows.values()) {
    if (entry.win.webContents === event.sender) return entry;
  }
  return null;
}

ipcMain.on('pet:set-hits', (event, rects) => {
  const entry = entryOfSender(event);
  if (!entry) return;
  if (Array.isArray(rects) && rects.length) {
    const valid = rects.filter((r) => r && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(r[k]) && r[k] >= 0));
    if (valid.length) entry.hits = valid;
  }
});

ipcMain.on('pet:drag-start', (event, msg) => {
  const entry = entryOfSender(event);
  if (!entry || !msg) return;
  stopWalk(entry, false);
  entry.dragging = true;
  entry.dx = Number(msg.dx) || 0;
  entry.dy = Number(msg.dy) || 0;
  try { entry.win.setIgnoreMouseEvents(false); entry.ignoring = false; } catch { /* ignore */ }
});

ipcMain.on('pet:drag-move', (event, msg) => {
  const entry = entryOfSender(event);
  if (!entry || !entry.dragging || !msg) return;
  const next = clampToScreen(Number(msg.screenX) - entry.dx, Number(msg.screenY) - entry.dy, { x: Number(msg.screenX), y: Number(msg.screenY) }, entry.width, entry.height);
  positions[entry.petId] = { ...next, lay: LAYOUT_VERSION };
  try { entry.win.setPosition(next.x, next.y); } catch { /* ignore */ }
});

ipcMain.on('pet:drag-end', (event) => {
  const entry = entryOfSender(event);
  if (!entry) return;
  entry.dragging = false;
  entry.nextWalkAt = Date.now() + 10000 + Math.random() * 15000;
  if (playArea && entry.pet) {
    try {
      const [px, py] = entry.win.getPosition();
      if (!charInsideArea(entry, px, py, playArea.points)) entry.nextWalkAt = Date.now() + 1200;
    } catch { /* ignore */ }
  }
  savePositions();
});

/** Right-click on the pet: native action picker built from the original dsh-pet animation categories. */
ipcMain.on('pet:menu', (event) => {
  const entry = entryOfSender(event);
  if (!entry || entry.win.isDestroyed()) return;
  const send = (file) => {
    if (!entry.win.isDestroyed()) entry.win.webContents.send('pet:play-action', file);
  };
  const notify = (text) => {
    if (!entry.win.isDestroyed()) entry.win.webContents.send('pet:notice', text);
  };
  const forced = (file, text) => {
    if (!entry.win.isDestroyed()) entry.win.webContents.send('pet:forced-action', { file, text });
  };
  const reasonText = {
    'outgoing-disabled': '你关闭了「允许到别人家串门」',
    'incoming-disabled': '对方现在不接待访客',
    'host-away': 'TA 家的孩子不在家，去也碰不上，先不去啦',
    'guests-home': '家里有客人，得先陪客人玩，等 TA 回家再出门',
    'dnd': '勿扰模式中',
    busy: '对方正在接待其他访客',
    full: '对方客厅已经坐满啦',
    unreachable: '连不上对方，可能离线或不在同一网络',
    'no-pets': '本机桌宠正在串门中',
    'no-address': '不知道对方地址，等下次心跳再试',
    'unknown-peer': '邻居信息已过期，请稍后再试',
  };
  const neighbors = latestState && Array.isArray(latestState.neighbors) ? latestState.neighbors : [];
  const template = [];

  // A visiting kid (the neighbour's child): the only thing you can do for them is
  // send them home — the host asks their own machine to fetch them back.
  if (entry.pet && entry.pet.guest) {
    const guestName = entry.pet.name || '小客人';
    const sendHome = async () => {
      try {
        const body = await localAction('/local/send-home', {
          fromInstanceId: entry.pet.fromInstanceId || '',
          petId: entry.pet.id || '',
        });
        if (!body || body.ok !== true) throw new Error(reasonText[body && body.reason] || (body && body.reason) || '没送成');
        log(`sent guest home -> ${guestName}`);
        notify(`${guestName} 回家啦，路上小心～`);
        void pollHost();
      } catch (error) {
        const text = `送 ${guestName} 回家失败：${error && error.message ? error.message : error}`;
        log(text);
        notify(text);
      }
    };
    template.push({ label: `🏠 送 ${guestName} 回家`, click: () => { void sendHome(); } });
    template.push({ type: 'separator' });
  }

  // Local pet only: visit / feeding / gifts / games / break.
  if (entry.pet && !entry.pet.guest) {
    const canGoOut = latestState ? latestState.canGoOut !== false : false;
    const dnd = latestState && latestState.dndEnabled === true;
    const guestsHere = Boolean(latestState && Array.isArray(latestState.guests) && latestState.guests.length);
    const goVisit = async (neighbor) => {
      try {
        const body = await localAction('/local/roam', { instanceId: neighbor.instanceId });
        if (!body || body.ok !== true) throw new Error(reasonText[body && body.reason] || (body && body.reason) || '出门失败');
        log(`visit started -> ${neighbor.name}`);
        void pollHost();
      } catch (error) {
        const text = `去「${neighbor.name}」家串门失败：${error && error.message ? error.message : error}`;
        log(text);
        notify(text);
      }
    };
    const visitSubmenu = neighbors.length
      ? neighbors.map((n) => {
          const blocked = !canGoOut || n.accepting === false || n.away === true;
          const reason = n.away === true ? '孩子不在家' : guestsHere ? '家里有客人' : dnd ? '勿扰中' : n.accepting === false ? '暂不接待' : '已停止出门';
          return { label: blocked ? `${n.name}（${reason}）` : n.name, enabled: !blocked, click: () => { void goVisit(n); } };
        })
      : [{ label: '附近还没有发现邻居', enabled: false }];
    if (neighbors.length && !canGoOut) visitSubmenu.push({ type: 'separator' }, { label: guestsHere ? '家里有客人，先陪客人玩' : dnd ? '当前是勿扰模式' : '你已关闭「允许到别人家串门」', enabled: false });
    template.push({ label: '出去玩', submenu: visitSubmenu });

    // Feed the pet: plays the matching original eating animation and bumps affection on the host.
    const feed = async (foodKey, label) => {
      try {
        const body = await localAction('/local/feed', { food: foodKey });
        if (!body || body.ok !== true) throw new Error(reasonText[body && body.reason] || '投喂失败');
        log(`fed ${foodKey} affection=${body.affection}`);
        forced(body.anim, body.text || `${label}真好吃～`);
      } catch (error) {
        const text = `投喂失败：${error && error.message ? error.message : error}`;
        log(text); notify(text);
      }
    };
    template.push({ label: '投喂', submenu: FOOD_ITEMS.map(([key, label]) => ({ label, click: () => { void feed(key, label); } })) });

    // Gifts and rock-paper-scissors with an online neighbor.
    let giftSubmenu = [{ label: '附近还没有发现邻居', enabled: false }];
    let gameSubmenu = [{ label: '附近还没有发现邻居', enabled: false }];
    if (neighbors.length) {
      const sendGift = async (neighbor, giftKey, label) => {
        try {
          const body = await localAction('/local/gift', { instanceId: neighbor.instanceId, gift: giftKey });
          if (!body || body.ok !== true) throw new Error(reasonText[body && body.reason] || '礼物没送出去');
          log(`gift sent -> ${neighbor.name} ${giftKey}`);
          notify(`已把${label}送给「${neighbor.name}」，等 TA 回礼吧～`);
        } catch (error) {
          const text = `送礼物失败：${error && error.message ? error.message : error}`;
          log(text); notify(text);
        }
      };
      const playGame = async (neighbor, moveKey, label) => {
        try {
          const body = await localAction('/local/game', { instanceId: neighbor.instanceId, move: moveKey });
          if (!body || body.ok !== true) throw new Error(reasonText[body && body.reason] || '游戏邀请没发出去');
          log(`game sent -> ${neighbor.name} ${moveKey}`);
        } catch (error) {
          const text = `找「${neighbor.name}」猜拳失败：${error && error.message ? error.message : error}`;
          log(text); notify(text);
        }
      };
      giftSubmenu = neighbors.map((n) => ({
        label: n.name,
        submenu: GIFT_ITEMS.map(([key, label]) => ({ label, click: () => { void sendGift(n, key, label); } })),
      }));
      gameSubmenu = neighbors.map((n) => ({
        label: n.name,
        submenu: GAME_ITEMS.map(([key, label]) => ({ label, click: () => { void playGame(n, key, label); } })),
      }));
    }
    // Multi-turn LLM conversation with a neighbor using the configured DSH model.
    const chatSubmenu = neighbors.map((n) => ({
      label: n.name,
      click: () => {
        void (async () => {
          try {
            const body = await localAction('/local/chat', { instanceId: n.instanceId });
            if (!body || body.ok !== true) throw new Error(reasonText[body && body.reason] || (body && body.reason) || '聊天发起失败');
            notify(body.model && body.model.available
              ? `已和「${n.name}」聊起来啦（用 ${body.model.provider}/${body.model.model}）～`
              : `已和「${n.name}」聊起来啦（未配置模型，用内置台词）～`);
          } catch (error) {
            const text = `和「${n.name}」聊天失败：${error && error.message ? error.message : error}`;
            log(text); notify(text);
          }
        })();
      },
    }));
    template.push({ label: '聊两句', submenu: chatSubmenu.length ? chatSubmenu : [{ label: '附近还没有发现邻居', enabled: false }] });
    template.push({ label: '送个小礼物', submenu: giftSubmenu });
    template.push({ label: '玩游戏', submenu: gameSubmenu });
    template.push({ label: '休息一下', click: () => forced('超大伸懒腰.webm', '起来活动活动吧～') });
    const applySizePreset = async (size, label) => {
      try {
        const body = await localAction('/local/appearance', { petSize: size });
        if (!body || body.ok !== true) throw new Error('调整失败');
        log(`size preset -> ${body.petSize}`);
        notify(`大小已经调成 ${label} 啦～`);
        void pollHost();
      } catch (error) {
        notify(`调整大小失败：${error && error.message ? error.message : error}`);
      }
    };
    template.push({
      label: '大小',
      submenu: [['小 320px', 320], ['中 462px', 462], ['大 560px', 560], ['超大 680px', 680]].map(([label, size]) => ({
        label,
        click: () => { void applySizePreset(size, label); },
      })),
    });
    if (playArea) template.push({ label: '移动活动范围…', click: () => openAreaPicker(entry, 'move') });
    template.push({
      label: playArea ? '重画活动范围…' : '画活动范围…',
      click: () => openAreaPicker(entry),
    });
    if (playArea) template.push({ label: '删除活动范围', click: () => clearPlayArea(entry) });
    template.push({ type: 'separator' });
  }

  template.push(
    { label: '随机来一个', click: () => send('__random__') },
    { label: '开心跃动', click: () => send('点击回应-开心跃动.webm') },
    { type: 'separator' },
  );
  for (const category of (ACTIONS && ACTIONS.categories) || []) {
    template.push({
      label: category.id,
      submenu: (category.actions || []).map((file) => ({
        label: file.replace(/\.webm$/, ''),
        click: () => send(file),
      })),
    });
  }
  if (ACTIONS && Array.isArray(ACTIONS.clicks)) {
    template.push({ type: 'separator' });
    template.push({
      label: '点击回应',
      submenu: ACTIONS.clicks.map((file) => ({
        label: file.replace(/^点击回应-/, '').replace(/\.webm$/, ''),
        click: () => send(file),
      })),
    });
  }
  Menu.buildFromTemplate(template).popup({ window: entry.win });
});

ipcMain.on('pet:action-log', (event, file) => {
  const entry = entryOfSender(event);
  if (entry) {
    // Which pack the clip came from is the first thing to check when a kid looks wrong.
    const species = (entry.pet && entry.pet.species) || 'whale';
    const pack = (VIDEO_BASES[species] || VIDEO_BASE).split('/').filter(Boolean).pop();
    log(`action played pet=${entry.petId} pack=${pack} ${String(file || '').slice(0, 80)}`);
  }
});

// ---- free roaming: the kid wanders around the screen on its own -----------

function notifyWalk(entry, walking, dir) {
  try {
    if (!entry.win.isDestroyed()) entry.win.webContents.send('pet:walk', { walking, dir });
  } catch { /* ignore */ }
}

function stopWalk(entry, save = true) {
  if (!entry || !entry.walk) return;
  const walk = entry.walk;
  clearInterval(walk.timer);
  entry.walk = null;
  notifyWalk(entry, false, walk.dir);
  entry.nextWalkAt = Date.now() + 12000 + Math.random() * 20000;
  if (save) {
    positions[entry.petId] = { x: walk.x, y: walk.y, lay: LAYOUT_VERSION };
    savePositions();
  }
}

function canWalkNow(entry) {
  if (!latestState || entry.dragging || entry.walk || entry.win.isDestroyed()) return false;
  if (areaPicker && !areaPicker.isDestroyed()) return false; // don't wander while the area is being drawn/moved
  if (latestState.dndEnabled === true) return false;
  if (latestState.nightSleepEnabled !== false) {
    const hour = new Date().getHours();
    if (hour >= 23 || hour < 7) return false;
  }
  return true;
}

function startWalk(entry) {
  if (!canWalkNow(entry)) return;
  let x; let y;
  try { [x, y] = entry.win.getPosition(); } catch { return; }
  const display = displayOf(entry, x, y);
  const area = display.workArea;
  const minX = area.x;
  const maxX = area.x + area.width - entry.width;
  const minY = area.y;
  const maxY = area.y + area.height - entry.height;
  // Where the other kids are (and are heading) — a walk must not bump into them.
  const others = otherCharRects(entry);
  const margin = Math.round(18 * (entry.width / W));
  const stacked = others.some((o) => rectsOverlap(charRectAt(entry, x, y), o, 0));
  let target = null;
  // A play area fences every kid's automatic wandering — our own kid AND visiting
  // guests. The parent can still drag any kid anywhere; if a kid is outside the area
  // (dragged out, or a new shape was drawn elsewhere), the next automatic walk simply
  // heads back inside it.
  const region = playArea;
  if (region) {
    target = pickAreaTarget(entry, x, y, region.points, polygonBBox(region.points), others, margin, stacked);
  } else {
    // Try a few random headings; keep the first one whose whole path is clear.
    for (let attempt = 0; attempt < 10 && !target; attempt++) {
      const dir = Math.random() < 0.5 ? -1 : 1;
      const distance = 140 + Math.random() * 460;
      let tx = Math.max(minX, Math.min(maxX, Math.round(x + dir * distance)));
      // At a screen edge: walk the other way instead of standing still.
      if (Math.abs(tx - x) < 60) tx = Math.max(minX, Math.min(maxX, Math.round(x - dir * distance)));
      const ty = Math.max(minY, Math.min(maxY, Math.round(y + (Math.random() * 140 - 70))));
      if (Math.abs(tx - x) < 30 && Math.abs(ty - y) < 10) continue;
      if (!pathIsClear(entry, x, y, tx, ty, others, margin, stacked)) continue;
      target = { tx, ty };
    }
  }
  if (!target) {
    // The screen / area is crowded right now: stay put and try again a little later.
    entry.nextWalkAt = Date.now() + 4000 + Math.random() * 4000;
    return;
  }
  const tx = target.tx;
  const ty = target.ty;
  const dx = tx - x;
  const dy = ty - y;
  const total = Math.hypot(dx, dy) || 1;
  const duration = Math.max(900, Math.min(9000, (total / 150) * 1000)); // ~150 px/s
  const walk = { fromX: x, fromY: y, targetX: tx, targetY: ty, dir: dx >= 0 ? 1 : -1, startedAt: Date.now(), duration, x, y, timer: null };
  const tick = () => {
    if (entry.walk !== walk || entry.win.isDestroyed()) return;
    const t = Math.min(1, (Date.now() - walk.startedAt) / walk.duration);
    const eased = 0.5 - 0.5 * Math.cos(Math.PI * t); // easeInOutSine
    walk.x = Math.round(walk.fromX + dx * eased);
    walk.y = Math.round(walk.fromY + dy * eased);
    try { entry.win.setPosition(walk.x, walk.y); } catch { /* ignore */ }
  };
  entry.walk = walk;
  notifyWalk(entry, true, walk.dir);
  walk.timer = setInterval(tick, 16);
  walk.timer.unref?.();
  tick();
  setTimeout(() => { if (entry.walk === walk) stopWalk(entry, true); }, duration + 100).unref?.();
  log(`walk pet=${entry.petId} -> ${tx},${ty} (${Math.round(duration)}ms)`);
}

function wanderTick() {
  const now = Date.now();
  for (const entry of windows.values()) {
    if (entry.walk || entry.dragging || entry.win.isDestroyed()) continue;
    if (latestState && latestState.departing) continue; // hold position during the goodbye
    // Two kids standing on top of each other (guest landed near the local kid, or the
    // parent dragged one onto the other): step out of the way soon instead of waiting
    // for the next random walk slot.
    try {
      const [px, py] = entry.win.getPosition();
      const stacked = otherCharRects(entry).some((o) => rectsOverlap(charRectAt(entry, px, py), o, 0));
      if (stacked && canWalkNow(entry) && (entry.nextWalkAt || 0) > now + 1500) entry.nextWalkAt = now + 800 + Math.random() * 1000;
    } catch { /* ignore */ }
    if (now < (entry.nextWalkAt || 0)) continue;
    if (!canWalkNow(entry)) { entry.nextWalkAt = now + 5000; continue; }
    startWalk(entry);
  }
}

/** Walk the leaving kid to the center of its display and hold, so the bye is visible. */
function walkToCenter(entry) {
  if (!entry || entry.win.isDestroyed()) return;
  stopWalk(entry, false);
  let x; let y;
  try { [x, y] = entry.win.getPosition(); } catch { return; }
  const display = displayOf(entry, x, y);
  const area = display.workArea;
  // Centre the character itself (not the taller window, whose top is bubble space).
  const scale = entry.width / W;
  const tx = Math.round(area.x + (area.width - entry.width) / 2);
  const ty = Math.max(area.y, Math.min(area.y + area.height - entry.height, Math.round(area.y + area.height / 2 - (CHAR_TOP + CHAR_BOX.h / 2) * scale)));
  const dx = tx - x;
  const dy = ty - y;
  if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
  const total = Math.hypot(dx, dy) || 1;
  const duration = Math.max(500, Math.min(1600, (total / 360) * 1000)); // ~360 px/s, quicker than a stroll
  const walk = { fromX: x, fromY: y, targetX: tx, targetY: ty, dir: dx >= 0 ? 1 : -1, startedAt: Date.now(), duration, x, y, timer: null };
  const tick = () => {
    if (entry.walk !== walk || entry.win.isDestroyed()) return;
    const t = Math.min(1, (Date.now() - walk.startedAt) / walk.duration);
    const eased = 0.5 - 0.5 * Math.cos(Math.PI * t);
    walk.x = Math.round(walk.fromX + dx * eased);
    walk.y = Math.round(walk.fromY + dy * eased);
    try { entry.win.setPosition(walk.x, walk.y); } catch { /* ignore */ }
  };
  entry.walk = walk;
  notifyWalk(entry, true, walk.dir); // walk animation while heading to center
  walk.timer = setInterval(tick, 16);
  walk.timer.unref?.();
  tick();
  setTimeout(() => { if (entry.walk === walk) { clearInterval(walk.timer); entry.walk = null; notifyWalk(entry, false, walk.dir); positions[entry.petId] = { x: walk.x, y: walk.y, lay: LAYOUT_VERSION }; savePositions(); } }, duration + 120).unref?.();
  log(`departure walk pet=${entry.petId} -> center ${tx},${ty} (${Math.round(duration)}ms)`);
}

function cursorTick() {
  let cursor;
  try { cursor = screen.getCursorScreenPoint(); } catch { return; }
  for (const entry of windows.values()) {
    if (entry.win.isDestroyed()) continue;
    if (entry.dragging) {
      if (entry.ignoring) {
        try { entry.win.setIgnoreMouseEvents(false); entry.ignoring = false; } catch { /* ignore */ }
      }
      continue;
    }
    let bounds;
    try { bounds = entry.win.getBounds(); } catch { continue; }
    const lx = cursor.x - bounds.x;
    const ly = cursor.y - bounds.y;
    const over = entry.hits.some((r) => lx >= r.x && lx <= r.x + r.w && ly >= r.y && ly <= r.y + r.h);
    const shouldIgnore = !over;
    if (shouldIgnore !== entry.ignoring) {
      try {
        entry.win.setIgnoreMouseEvents(shouldIgnore, { forward: true });
        entry.ignoring = shouldIgnore;
      } catch {
        try {
          entry.win.setIgnoreMouseEvents(shouldIgnore);
          entry.ignoring = shouldIgnore;
        } catch { /* ignore */ }
      }
    }
  }
  // Reveal the outline only while the cursor is over our kid (short grace period so it
  // does not blink when the cursor crosses a pixel edge); drawing/moving overlays hide it.
  const overlayOpen = Boolean(areaPicker && !areaPicker.isDestroyed());
  areaRingHovered = Boolean(playArea && !overlayOpen && cursorOverPet(cursor));
  if (areaRingHovered) revealPlayAreaRing();
  else scheduleHidePlayAreaRing();
}

app.on('second-instance', () => app.exit(0));
process.on('SIGTERM', () => app.exit(0));
process.on('SIGINT', () => app.exit(0));
app.on('window-all-closed', () => { /* keep polling so the pet can return from a visit */ });

app.whenReady().then(async () => {
  log('helper starting');
  loadPositions();
  loadPlayArea();
  syncPlayAreaRing();
  await pollHost();
  if (playArea) nudgePets(1800);
  pollTimer = setInterval(pollHost, 800);
  cursorTimer = setInterval(cursorTick, 60);
  wanderTimer = setInterval(wanderTick, 500);
});

app.on('before-quit', () => {
  if (pollTimer) clearInterval(pollTimer);
  if (cursorTimer) clearInterval(cursorTimer);
  if (wanderTimer) clearInterval(wanderTimer);
  try { if (areaPicker && !areaPicker.isDestroyed()) areaPicker.destroy(); } catch { /* ignore */ }
  try { if (areaRing && !areaRing.isDestroyed()) areaRing.destroy(); } catch { /* ignore */ }
});
