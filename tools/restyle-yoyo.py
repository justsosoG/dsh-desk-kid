#!/usr/bin/env python3
"""Render the "yoyo酱" action pack from the original transparent clips.

The 115 shipped clips are hand-made 3D renders of an indigo whale maid. This tool
re-skins that footage into yoyo酱 — an orange helmet-hair kid in an ivory cape dress
with red polka dots, warm brown dot eyes and a little purple ghost on her head — while
keeping every frame's motion, props, mouth expressions and ink outlines intact.

How it works, per frame:
  1. decode RGBA (VP9 alpha) and measure the silhouette: bonnet apex, head centre and
     width, feet line, per-row left/right edges
  2. split the pixels into materials. Hair and dress are the *same* indigo, so the split
     is by lightness + region, not by hue:
        ink     dark pixels hugging the silhouette  -> kept as line art
        hair    the rest of the indigo mass         -> glossy orange
        dress   dark indigo below the neck          -> warm ivory
        white   the lace cap                        -> orange (it becomes the helmet)
        white   the apron / lace below the neck     -> ivory
        skin    warm low-chroma pixels              -> cream plastic
        shadow  everything else dark                -> shaded orange / shaded ivory
  3. erase the whale spout arc above the bonnet, repaint the iris brown, stamp red dots
     on the garment and draw the ghost
  4. anchors are smoothed across frames so the dots and the ghost travel with the body
     instead of jittering

Usage:
    python3 tools/restyle-yoyo.py --only 待机呼吸休闲      # one clip, for eyeballing
    python3 tools/restyle-yoyo.py                          # the whole pack
"""
import argparse
import math
import os
import subprocess
import sys
import wave
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC_DIR = os.path.join(ROOT, 'assets', 'actions')
DST_DIR = os.path.join(ROOT, 'assets', 'actions-yoyo')

# --------------------------------------------------------------------- palette
HELMET = (24.0, 0.86, (0.55, 0.60))   # glossy orange helmet-hair
CAPE = (40.0, 0.17, (0.34, 0.62))     # warm ivory garment
FACE = (30.0, 0.15, (0.30, 0.66))     # cream plastic face
DOT = (226, 58, 58)                   # yoyo red
INK = (74, 52, 48)
GHOST = (112, 52, 190)
GHOST_EYE = (255, 168, 40)

CFG = dict(ghost=True, dots=True, freckles=True, red_shoes=True, emblem_dot=True, dot_r=0.052)
CRF = int(os.environ.get('YOYO_CRF', '44'))


# ------------------------------------------------------------------ colour math
def rgb_to_hsv(rgb):
    r, g, b = (rgb[..., i] / 255.0 for i in range(3))
    mx = np.maximum(np.maximum(r, g), b)
    mn = np.minimum(np.minimum(r, g), b)
    diff = mx - mn
    hue = np.zeros_like(mx)
    nz = diff > 1e-6
    idx = nz & (mx == r)
    hue[idx] = ((g - b)[idx] / diff[idx]) % 6
    idx = nz & (mx == g) & (mx != r)
    hue[idx] = ((b - r)[idx] / diff[idx]) + 2
    idx = nz & (mx == b) & (mx != g) & (mx != r)
    hue[idx] = ((r - g)[idx] / diff[idx]) + 4
    with np.errstate(invalid='ignore', divide='ignore'):
        sat = np.where(mx > 1e-6, diff / mx, 0.0)
    return hue * 60.0, sat, mx


def hsv_to_rgb(h, s, v):
    h = (h % 360.0) / 60.0
    i = np.floor(h).astype(np.int64) % 6
    f = h - np.floor(h)
    p = v * (1 - s)
    q = v * (1 - s * f)
    t = v * (1 - s * (1 - f))
    r = np.select([i == 0, i == 1, i == 2, i == 3, i == 4, i == 5], [v, q, p, p, t, v])
    g = np.select([i == 0, i == 1, i == 2, i == 3, i == 4, i == 5], [t, v, v, q, p, p])
    b = np.select([i == 0, i == 1, i == 2, i == 3, i == 4, i == 5], [p, p, t, v, v, q])
    return (np.stack([r, g, b], -1) * 255.0).clip(0, 255).astype(np.uint8)


# ------------------------------------------------------------------- geometry
def silhouette_stats(arr):
    a = arr[..., 3]
    solid = a > 190
    rows = np.nonzero(solid.any(1))[0]
    if not len(rows):
        return None
    widths = solid.sum(1)
    thick = np.nonzero(widths > 46)[0]
    apex = int(thick[0]) if len(thick) else int(rows[0])
    band = solid[apex:apex + 90]
    xs = np.nonzero(band.any(0))[0]
    head_cx = float((xs.min() + xs.max()) / 2) if len(xs) else arr.shape[1] / 2
    head_w = float(xs.max() - xs.min()) if len(xs) else 120.0
    right = np.full(arr.shape[0], -1.0)
    for y in rows:
        run = np.flatnonzero(solid[y])
        if len(run):
            right[y] = run.max()
    return dict(top=int(rows[0]), bottom=int(rows[-1]), apex=apex, head_cx=head_cx,
                head_w=head_w, right=right, solid=solid)


def smooth(st, prev):
    """Exponential smoothing of the anchors so decorations ride the body, not the noise."""
    if prev is None:
        return st, dict(apex=st['apex'], head_cx=st['head_cx'], head_w=st['head_w'],
                        bottom=st['bottom'])
    k = 0.35
    out = dict(st)
    s = prev
    s['apex'] = out['apex'] = round((1 - k) * s['apex'] + k * st['apex'])
    s['head_cx'] = out['head_cx'] = (1 - k) * s['head_cx'] + k * st['head_cx']
    s['head_w'] = out['head_w'] = (1 - k) * s['head_w'] + k * st['head_w']
    s['bottom'] = out['bottom'] = round((1 - k) * s['bottom'] + k * st['bottom'])
    return out, s


# ---------------------------------------------------------------------- masks
def classify(arr, st):
    rgb = arr[..., :3].astype(np.float64)
    a = arr[..., 3]
    hue, sat, val = rgb_to_hsv(rgb)
    solid = a > 8
    blue = solid & (hue > 176) & (hue < 280) & (sat > 0.12)
    skin = solid & (hue > 2) & (hue < 60) & (sat > 0.04) & (val > 0.58) & ~blue
    white = solid & (sat < 0.16) & (val > 0.60) & ~blue & ~skin
    ink = solid & (val < 0.34) & ndimage.binary_dilation(~(a > 190), iterations=1)
    neck = int(st['apex'] + st['head_w'] * 0.86)
    ys = np.arange(arr.shape[0])[:, None] * np.ones((1, arr.shape[1]))
    below_neck = ys > neck
    dress = blue & (val < 0.47) & below_neck & ~ink
    hair = blue & ~dress & ~ink
    return dict(hue=hue, sat=sat, val=val, solid=solid, blue=blue, white=white, skin=skin,
                hair=hair, dress=dress, ink=ink, neck=neck, ys=ys)


def face_box(cls, st):
    sk = cls['skin']
    rows = np.nonzero(sk.sum(1) >= 20)[0]
    if not len(rows):
        return None
    top = int(rows[0])
    band = sk[top:top + 90]
    cols = np.nonzero(band.any(0))[0]
    if not len(cols):
        return None
    rr = np.nonzero(band.sum(1) >= 8)[0]
    chin = top + min(int(rr.max()) if len(rr) else 60, int(st['head_w'] * 0.44))
    return (int(cols.min()), int(cols.max()), top, chin)


def eye_boxes(cls, face, pad=2):
    fx0, fx1, fy0, fy1 = face
    fh = max(20, fy1 - fy0)
    hue, sat, val = cls['hue'], cls['sat'], cls['val']
    dark = cls['solid'] & ((val < 0.62) | ((hue > 176) & (hue < 280) & (sat > 0.20)))
    r0, r1 = int(fy0 + fh * 0.12), int(fy0 + fh * 0.70)
    band = np.zeros_like(dark)
    band[r0:r1, fx0:fx1 + 1] = True
    m = dark & band
    cols = np.nonzero(m.sum(0) > max(2, fh * 0.10))[0]
    out = np.zeros_like(dark)
    if len(cols) < 6:
        return out
    groups, cur = [], [cols[0]]
    for c in cols[1:]:
        if c - cur[-1] <= 5:
            cur.append(c)
        else:
            groups.append(cur)
            cur = [c]
    groups.append(cur)
    groups = [g for g in groups if len(g) > 3]
    if len(groups) > 2:
        groups = sorted(groups, key=len, reverse=True)[:2]
    for g in groups:
        x0, x1 = g[0], g[-1]
        rows = np.nonzero(m[:, x0:x1 + 1].any(1))[0]
        rows = rows[(rows >= r0) & (rows <= r1)]
        if len(rows):
            out[max(0, rows.min() - pad):rows.max() + pad + 1, max(0, x0 - pad):x1 + pad + 1] = True
    return out


# --------------------------------------------------------------------- paint
def recolour(arr, st, cls, cfg, face):
    hue, sat, val = cls['hue'], cls['sat'], cls['val']
    h2, s2, v2 = hue.copy(), sat.copy(), val.copy()

    def apply(mask, th, ts, curve):
        g, o = curve
        h2[mask] = th
        s2[mask] = ts
        v2[mask] = np.clip(val[mask] * g + o, 0.0, 1.0)

    cap = cls['white'] & (cls['ys'] < st['apex'] + st['head_w'] * 0.62)
    apply(cls['hair'] | cap, *HELMET)
    apply(cls['dress'] | (cls['white'] & ~cap), *CAPE)
    apply(cls['skin'], *FACE)
    h2[cls['ink']] = 28.0
    s2[cls['ink']] = np.clip(cls['sat'][cls['ink']] * 0.55 + 0.10, 0.10, 0.40)
    v2[cls['ink']] = np.clip(val[cls['ink']] * 1.15, 0.0, 0.34)

    shadow = cls['solid'] & (sat < 0.22) & (val < 0.66) & ~cls['skin'] & ~cls['white'] & ~cls['blue']
    sh_head = shadow & (cls['ys'] < cls['neck'])
    sh_body = shadow & ~sh_head
    h2[sh_head] = 20.0
    s2[sh_head] = np.clip(sat[sh_head] * 0.6 + 0.50, 0.34, 0.66)
    v2[sh_head] = np.clip(val[sh_head] * 1.15 + 0.30, 0.32, 0.86)
    h2[sh_body] = 40.0
    s2[sh_body] = np.clip(sat[sh_body] * 0.6 + 0.14, 0.10, 0.34)
    v2[sh_body] = np.clip(val[sh_body] * 0.95 + 0.22, 0.0, 0.86)

    if face:
        boxes = eye_boxes(cls, face)
        # The hair hangs in front of the eyes and sits in the same mid-value band, so the
        # eye ramp only takes the bright iris and the dark pupil; the middle band stays
        # hair-coloured, which is exactly what a strand crossing an eye should look like.
        bright = boxes & cls['blue'] & (val > 0.66)
        pupil = boxes & cls['blue'] & (val <= 0.40)
        for mask, (th, ts, tv) in ((bright, (22.0, 0.42, (0.72, 0.02))), (pupil, (20.0, 0.38, (0.85, 0.0)))):
            mask = ndimage.binary_opening(mask, structure=np.ones((2, 2)))
            lab, n = ndimage.label(mask)
            if n:
                sizes = ndimage.sum(mask, lab, np.arange(1, n + 1))
                mask = np.isin(lab, np.nonzero(sizes >= 12)[0] + 1)
            h2[mask] = th
            s2[mask] = np.clip(sat[mask] * ts + 0.10, 0.16, 0.55)
            v2[mask] = np.clip(val[mask] * tv[0] + tv[1], 0.05, 0.62)

    if cfg.get('emblem_dot', True):
        blob = cls['hair'] & (cls['ys'] > cls['neck'] + 6) & (cls['ys'] < st['bottom'] - st['head_w'] * 0.18)
        h2[blob] = CAPE[0]
        s2[blob] = CAPE[1]
        v2[blob] = np.clip(val[blob] * CAPE[2][0] + CAPE[2][1] + 0.04, 0.0, 1.0)

    rgb = hsv_to_rgb(h2, s2, v2).astype(np.float64)
    if cfg.get('red_shoes', True):
        shoe = cls['solid'] & (cls['ys'] > st['bottom'] - st['head_w'] * 0.20) & (val < 0.55)
        rgb[shoe] = rgb[shoe] * 0.25 + np.array(DOT, dtype=np.float64) * 0.75
    out = arr.copy()
    out[..., :3] = rgb.clip(0, 255).astype(np.uint8)
    return out


def add_freckles(img, cls, face):
    x0, x1, y0, y1 = face
    fw = max(20.0, x1 - x0)
    layer = Image.new('RGBA', img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    base = y0 + (y1 - y0) * 0.55
    for side in (-1, 1):
        bx = (x0 + x1) / 2 + side * fw * 0.30
        for k in range(3):
            r = fw * 0.009
            cx = bx + (k - 1) * r * 3.4
            cy = base + r * 3.5 + (k % 2) * r * 2.6
            d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(198, 126, 104, 190))
        d.ellipse([bx - fw * 0.10, base + fw * 0.01, bx + fw * 0.10, base + fw * 0.09],
                  fill=(250, 150, 140, 52))
    img.alpha_composite(layer)
    return img


def stamp_dots(img, cls, st, cfg, anchor):
    garment = (cls['dress'] | (cls['white'] & ~cls['skin'])) & (cls['ys'] > cls['neck'])
    ys, xs = np.nonzero(garment)
    if len(xs) < 400:
        return img
    cx, cy = xs.mean(), ys.mean()
    if anchor is None:
        anchor = [cx, cy]
    else:
        anchor[0] += (cx - anchor[0]) * 0.35
        anchor[1] += (cy - anchor[1]) * 0.35
    h = max(20.0, ys.max() - ys.min())
    r = max(3.0, h * cfg['dot_r'])
    layer = Image.new('RGBA', img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    step = r * 3.1
    k = 0
    yy = anchor[1] - h * 0.62
    while yy < anchor[1] + h * 0.62:
        xx = anchor[0] - h * 0.55 + (r * 1.55 if k % 2 else 0.0)
        while xx < anchor[0] + h * 0.6:
            d.ellipse([xx - r, yy - r, xx + r, yy + r], fill=(*DOT, 255))
            xx += step
        yy += step * 0.86
        k += 1
    mask = Image.fromarray((garment * 255).astype(np.uint8), 'L')
    img.alpha_composite(Image.composite(layer, Image.new('RGBA', img.size, (0, 0, 0, 0)), mask))
    return img


def draw_ghost(img, st, cfg):
    aw, cx, apex = st['head_w'], st['head_cx'], st['apex']
    layer = Image.new('RGBA', img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    gw, gh = aw * 0.165, aw * 0.175
    gx = cx - aw * 0.16
    gy = apex - gh * 0.18
    d.rounded_rectangle([gx - gw, gy - gh * 0.5, gx + gw, gy + gh * 0.55], radius=gw * 0.9,
                        fill=(*GHOST, 255), outline=(52, 22, 96, 255), width=3)
    for side in (-1, 1):
        d.polygon([(gx + side * gw * 0.85, gy - gh * 0.10),
                   (gx + side * gw * 1.55, gy - gh * 0.34),
                   (gx + side * gw * 1.05, gy + gh * 0.30)],
                  fill=(*GHOST, 255), outline=(52, 22, 96, 255))
    for side in (-1, 1):
        ex = gx + side * gw * 0.40
        d.ellipse([ex - gw * 0.16, gy - gh * 0.16, ex + gw * 0.16, gy + gh * 0.06], fill=(*GHOST_EYE, 255))
    img.alpha_composite(layer)
    return img


def restyle_frame(arr, state):
    """One frame in, one frame out. `state` carries the smoothed anchors."""
    st = silhouette_stats(arr)
    if st is None:
        return arr, state
    st, state['anchors'] = smooth(st, state.get('anchors'))
    out = arr.copy()
    out[:max(0, st['apex'] - 1), :, 3] = 0          # erase the whale spout arc
    cls = classify(out, st)
    face = face_box(cls, st)
    out = recolour(out, st, cls, CFG, face)
    img = Image.fromarray(out)
    if face and CFG.get('freckles', True):
        img = add_freckles(img, cls, face)
    if CFG.get('dots', True):
        img = stamp_dots(img, cls, st, CFG, state.get('dot_anchor'))
        state['dot_anchor'] = state.get('dot_anchor') or None
    if CFG.get('ghost', True):
        img = draw_ghost(img, st, CFG)
    return np.asarray(img), state


# ------------------------------------------------------------------ clip driver
def probe(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                          '-show_entries', 'stream=width,height,r_frame_rate',
                          '-of', 'default=noprint_wrappers=1', path],
                         capture_output=True, text=True, check=True).stdout
    kv = dict(l.split('=', 1) for l in out.strip().splitlines() if '=' in l)
    num, den = kv['r_frame_rate'].split('/')
    return int(kv['width']), int(kv['height']), (int(num) / int(den)) or 24.0


def process_clip(name, force=False):
    src = os.path.join(SRC_DIR, name)
    dst = os.path.join(DST_DIR, name)
    if not force and os.path.exists(dst) and os.path.getsize(dst) > 1024:
        return (name, 'skip', 0)
    w, h, fps = probe(src)
    nbytes = w * h * 4
    dec = subprocess.Popen(['ffmpeg', '-v', 'error', '-c:v', 'libvpx-vp9', '-i', src,
                            '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'],
                           stdout=subprocess.PIPE, bufsize=nbytes)
    enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba',
                            '-s', f'{w}x{h}', '-r', f'{fps:.6f}', '-i', '-',
                            '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0',
                            '-crf', str(CRF), '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1',
                            '-auto-alt-ref', '0', dst],
                           stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    state = {}
    frames = 0
    while True:
        buf = dec.stdout.read(nbytes)
        if not buf or len(buf) < nbytes:
            break
        arr = np.frombuffer(buf, dtype=np.uint8).reshape((h, w, 4)).copy()
        arr, state = restyle_frame(arr, state)
        enc.stdin.write(arr.tobytes())
        frames += 1
    enc.stdin.close()
    err = enc.stderr.read().decode(errors='ignore')
    code = enc.wait()
    dec.stdout.close()
    dec.wait()
    if code != 0:
        return (name, f'encode-failed rc={code}: {err[-200:]}', frames)
    return (name, 'ok', frames)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', help='render a single clip name (with or without .webm)')
    ap.add_argument('--workers', type=int, default=max(1, (os.cpu_count() or 4) // 2))
    ap.add_argument('--force', action='store_true')
    args = ap.parse_args()
    os.makedirs(DST_DIR, exist_ok=True)
    names = [f'{args.only}.webm'] if args.only and not args.only.endswith('.webm') else \
        ([args.only] if args.only else sorted(f for f in os.listdir(SRC_DIR) if f.endswith('.webm')))
    print(f'{len(names)} clips -> {DST_DIR} (workers={args.workers})', flush=True)
    done = fails = 0
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        for name, status, frames in pool.map(process_clip, names, chunksize=1):
            if status == 'ok' or status == 'skip':
                done += 1
            else:
                fails += 1
                print(f'  FAIL {name}: {status}', flush=True)
            if (done + fails) % 10 == 0 or status not in ('ok', 'skip'):
                print(f'  [{done + fails}/{len(names)}] {name} {status} {frames}f', flush=True)
    print(f'done: {done} rendered, {fails} failed', flush=True)
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
