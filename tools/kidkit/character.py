"""The kid: a brand-new character drawn from scratch with vector shapes.

Nothing here reads the original footage — this is a puppet. `draw_kid()` takes a pose
dictionary (where the body is, how it squashes, where the arms are, what the face is
doing) and paints it. Everything is drawn at 2x and downsampled so the edges stay clean.

Design (after the reference the user supplied): an orange helmet-hair kid with blunt
bangs, a cream face, tiny wide-set dot eyes, blush and freckles, an ivory bell cape with
red polka dots, stubby paws, red socks with black shoes, and a little purple ghost
riding on top of the head.
"""
import math

import numpy as np
from PIL import Image, ImageDraw

ORANGE = (242, 130, 34)
ORANGE_DK = (214, 100, 22)
ORANGE_HI = (255, 186, 116)
CREAM = (252, 238, 216)
IVORY = (249, 241, 226)
DOT = (224, 60, 58)
SHOE = (58, 44, 44)
SOCK = (228, 66, 60)
INK = (120, 88, 74)
EYE = (74, 48, 44)
MOUTH = (200, 88, 88)
TONGUE = (240, 138, 146)
BLUSH = (250, 152, 150)
FRECKLE = (204, 140, 116)
GHOST = (118, 60, 196)
GHOST_DK = (74, 34, 128)
GHOST_EYE = (255, 180, 52)

SS = 2


def _ell(d, a, b, **kw):
    d.ellipse([a[0], a[1], b[0], b[1]], **kw)


def _capsule(d, a, b, rad, fill, outline=None, ow=2):
    """A rounded thick segment: outline pass first, then the fill pass."""
    if outline is not None:
        d.line([a, b], fill=outline, width=int(2 * rad + 2 * ow), joint='curve')
        _ell(d, (a[0] - rad - ow, a[1] - rad - ow), (a[0] + rad + ow, a[1] + rad + ow), fill=outline)
        _ell(d, (b[0] - rad - ow, b[1] - rad - ow), (b[0] + rad + ow, b[1] + rad + ow), fill=outline)
    d.line([a, b], fill=fill, width=int(2 * rad), joint='curve')
    _ell(d, (a[0] - rad, a[1] - rad), (a[0] + rad, a[1] + rad), fill=fill)
    _ell(d, (b[0] - rad, b[1] - rad), (b[0] + rad, b[1] + rad), fill=fill)


def _bell(d, cx, top, bot, w_top, w_bot, fill, outline, ow):
    """A cape: sides bow outward, hem is a shallow arc."""
    left, right = [], []
    steps = 16
    for i in range(steps + 1):
        t = i / steps
        # quadratic ease so the flare starts slow and widens near the hem
        e = t * t * 0.55 + t * 0.45
        half = w_top + (w_bot - w_top) * e
        y = top + (bot - top) * t
        left.append((cx - half, y))
        right.append((cx + half, y))
    hem = []
    for i in range(9):
        t = i / 8
        x = cx - w_bot + 2 * w_bot * t
        hem.append((x, bot + w_bot * 0.16 * math.sin(math.pi * t)))
    poly = left + hem + right[::-1]
    d.polygon(poly, fill=fill)
    d.line(poly + [poly[0]], fill=outline, width=ow, joint='curve')


def default_pose(**over):
    p = dict(
        x=320.0, feet=330.0, r=88.0,
        squash=1.0, rot=0.0,
        head_dx=0.0, head_dy=0.0, head_rot=0.0,
        arm_l=0.0, arm_r=0.0, arm_l_spread=0.0, arm_r_spread=0.0,
        leg_l=0.0, leg_r=0.0,
        eye=1.0, eye_l=None, eye_r=None, look=(0.0, 0.0),
        brow=0.0, mouth='smile', mouth_open=0.0, blush=0.5,
        ghost=True, ghost_bob=0.0, sweat=0.0, anger=0.0, sparkle=0.0, zzz=0.0, note=0.0,
    )
    p.update(over)
    if p['eye_l'] is None:
        p['eye_l'] = p['eye']
    if p['eye_r'] is None:
        p['eye_r'] = p['eye']
    return p


def draw_kid(pose, size=(640, 360), scale=1.0, prop=None):
    p = pose
    W, H = size
    img = Image.new('RGBA', (W * SS, H * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    r = p['r'] * SS * scale
    ow = max(2, int(r * 0.028))
    sq = float(np.clip(p['squash'], 0.72, 1.35))
    cx = p['x'] * SS
    rot = p['rot']

    # ---- proportions (all from the head radius) ----
    head_r = r
    body_top_off = head_r * 0.80
    body_h = head_r * 1.02 * sq
    body_w_top = head_r * 0.44
    body_w_bot = head_r * 0.80 * (2 - sq) ** 0.6
    leg_h = head_r * 0.26
    feet = p['feet'] * SS
    hip = feet - leg_h - body_h * 0.5
    top = hip - body_h * 0.5
    bot = hip + body_h * 0.5
    hy = top - head_r * 0.86 + p['head_dy'] * SS
    hx = cx + p['head_dx'] * SS

    def T(pt):
        if not rot:
            return pt
        return _rot(pt, rot, (cx, hip))

    def _rot(pt, ang, about):
        c, s = math.cos(ang), math.sin(ang)
        x, y = pt[0] - about[0], pt[1] - about[1]
        return (about[0] + x * c - y * s, about[1] + x * s + y * c)

    # ---- legs ----
    for side, lift in ((-1, p['leg_l']), (1, p['leg_r'])):
        lx = hx * 0 + cx + side * head_r * 0.30
        ly = bot - head_r * 0.06 - lift * head_r * 0.26
        _capsule(d, T((lx, ly)), T((lx, ly + leg_h * 0.72)), head_r * 0.115, (*CREAM, 255), (*INK, 255), ow)
        _capsule(d, T((lx, ly + leg_h * 0.55)), T((lx, ly + leg_h * 0.95)), head_r * 0.125, (*SOCK, 255), (*INK, 255), ow)
        _ell(d, T((lx - head_r * 0.19, ly + leg_h * 0.82)), T((lx + head_r * 0.19, ly + leg_h * 1.22)),
             fill=(*SHOE, 255), outline=(*INK, 255), width=ow)

    # ---- cape ----
    _bell(d, cx, top, bot, body_w_top, body_w_bot, (*IVORY, 255), (*INK, 255), ow)
    # collar
    _ell(d, (cx - body_w_top * 0.92, top - head_r * 0.10), (cx + body_w_top * 0.92, top + head_r * 0.16),
         fill=(*IVORY, 255), outline=(*INK, 255), width=ow)
    # polka dots in the cape's own space
    for i in range(4):
        fy = (i + 0.55) / 4
        yy = top + (bot - top) * fy
        half = body_w_top + (body_w_bot - body_w_top) * (fy * fy * 0.55 + fy * 0.45)
        for j in range(3):
            fx = (j + 0.5 + (0.5 if i % 2 else 0.0)) / (3 + (1 if i % 2 else 0))
            xx = cx - half * 0.80 + half * 1.60 * fx
            dr = head_r * 0.068
            if abs(xx - cx) < half * 0.86:
                _ell(d, T((xx - dr, yy - dr)), T((xx + dr, yy + dr)), fill=(*DOT, 255))

    # ---- arms ----
    for side, ang, spread in ((-1, p['arm_l'], p['arm_l_spread']), (1, p['arm_r'], p['arm_r_spread'])):
        sh = (cx + side * (body_w_top * 0.85), top + body_h * 0.14)
        a = math.pi / 2 - side * (ang * 1.5 + side * 0.0)
        # ang>0 lifts the arm; spread pushes it outward
        dirx = side * (0.30 + spread * 0.55)
        diry = 1.0 - ang * 1.45
        n = math.hypot(dirx, diry) or 1.0
        ln = head_r * (0.52 + spread * 0.16)
        el = (sh[0] + dirx / n * ln, sh[1] + diry / n * ln)
        _capsule(d, T(sh), T(el), head_r * 0.115, (*CREAM, 255), (*INK, 255), ow)
        pr = head_r * 0.155
        _ell(d, T((el[0] - pr, el[1] - pr)), T((el[0] + pr, el[1] + pr)),
             fill=(*CREAM, 255), outline=(*INK, 255), width=ow)
        for k in (-1, 0, 1):   # finger bumps
            fa = math.atan2(el[1] - sh[1], el[0] - sh[0]) + k * 0.62
            bx, by = el[0] + math.cos(fa) * pr * 0.80, el[1] + math.sin(fa) * pr * 0.80
            _ell(d, (bx - pr * 0.30, by - pr * 0.30), (bx + pr * 0.30, by + pr * 0.30), fill=(*CREAM, 255))

    # ---- head ----
    _ell(d, (hx - head_r, hy - head_r * 0.97), (hx + head_r, hy + head_r * 0.97),
         fill=(*ORANGE, 255), outline=(*INK, 255), width=ow)
    # face window
    fw, fh = head_r * 0.66, head_r * 0.60
    wy = hy + head_r * 0.20
    d.rounded_rectangle([hx - fw, wy - fh * 0.55, hx + fw, wy + fh],
                        radius=fh * 0.62, fill=(*CREAM, 255))
    # blunt bangs over the top of the window, with a soft scalloped edge
    d.rounded_rectangle([hx - fw * 1.02, wy - fh * 0.62, hx + fw * 1.02, wy + fh * 0.06],
                        radius=fh * 0.30, fill=(*ORANGE, 255))
    for k in range(3):
        sx = hx - fw * 0.66 + k * fw * 0.66
        _ell(d, (sx - fw * 0.34, wy - fh * 0.06), (sx + fw * 0.34, wy + fh * 0.16), fill=(*ORANGE, 255))
    d.line([(hx - fw * 1.0, wy + fh * 0.05), (hx + fw * 1.0, wy + fh * 0.05)],
           fill=(*ORANGE_DK, 90), width=max(1, int(ow * 0.7)))
    # glossy crescent
    d.arc([hx - head_r * 0.74, hy - head_r * 0.80, hx + head_r * 0.10, hy - head_r * 0.06],
          205, 295, fill=(*ORANGE_HI, 210), width=max(2, int(head_r * 0.075)))

    # ---- eyes ----
    ew = fw * 0.215
    ey_y = wy + fh * 0.44
    for side, openf in ((-1, p['eye_l']), (1, p['eye_r'])):
        exx = hx + side * fw * 0.52
        oh = ew * 1.22 * max(0.06, float(np.clip(openf, 0.0, 1.0)))
        if openf < 0.16:
            d.arc([exx - ew * 1.05, ey_y - ew * 0.7, exx + ew * 1.05, ey_y + ew * 0.7], 20, 160,
                  fill=(*EYE, 255), width=ow)
        else:
            _ell(d, (exx - ew, ey_y - oh), (exx + ew, ey_y + oh), fill=(*EYE, 255))
            hxr = exx + p['look'][0] * ew * 0.34 - ew * 0.10
            hyr = ey_y + p['look'][1] * oh * 0.30 - oh * 0.20
            _ell(d, (hxr, hyr), (hxr + ew * 0.52, hyr + oh * 0.52), fill=(255, 255, 255, 240))
            _ell(d, (exx + ew * 0.05, ey_y + oh * 0.18), (exx + ew * 0.42, ey_y + oh * 0.55),
                 fill=(255, 255, 255, 130))
        if abs(p['brow']) > 0.02:
            by = ey_y - oh * 2.3
            d.line([(exx - ew * 1.15, by - p['brow'] * ew * 0.55 * side),
                    (exx + ew * 1.15, by + p['brow'] * ew * 0.55 * side)],
                   fill=(*ORANGE_DK, 255), width=ow)
    # ---- blush + freckles (kept faint: they sit under the eyes, not across them) ----
    for side in (-1, 1):
        bx = hx + side * fw * 0.74
        by = ey_y + fh * 0.34
        al = int(58 * float(np.clip(p['blush'], 0, 1)))
        _ell(d, (bx - fw * 0.24, by - fh * 0.07), (bx + fw * 0.24, by + fh * 0.07),
             fill=(*BLUSH, al))
        for k in (-1, 0, 1):
            dr = fw * 0.017
            _ell(d, (bx + k * fw * 0.13 - dr, by - fh * 0.10 - dr),
                 (bx + k * fw * 0.13 + dr, by - fh * 0.10 + dr), fill=(*FRECKLE, 150))
    # ---- mouth ----
    mx, my = hx, wy + fh * 0.86
    mo = float(np.clip(p['mouth_open'], 0.0, 1.0))
    kind = p['mouth']
    if kind in ('open', 'o') or mo > 0.32:
        rw, rh = fw * (0.17 + 0.09 * mo), fh * (0.12 + 0.30 * mo)
        _ell(d, (mx - rw, my - rh * 0.45), (mx + rw, my + rh), fill=(*MOUTH, 255),
             outline=(*INK, 255), width=ow)
        _ell(d, (mx - rw * 0.52, my + rh * 0.20), (mx + rw * 0.52, my + rh * 0.95), fill=(*TONGUE, 255))
    elif kind == 'flat':
        d.line([(mx - fw * 0.13, my), (mx + fw * 0.13, my)], fill=(*INK, 255), width=ow)
    elif kind == 'sad':
        d.arc([mx - fw * 0.16, my - fw * 0.13, mx + fw * 0.16, my + fw * 0.13], 200, 340,
              fill=(*INK, 255), width=ow)
    elif kind == 'grin':
        d.pieslice([mx - fw * 0.26, my - fw * 0.20, mx + fw * 0.26, my + fw * 0.22], 0, 180,
                   fill=(*MOUTH, 255), outline=(*INK, 255), width=ow)
    else:
        d.arc([mx - fw * 0.16, my - fw * 0.11, mx + fw * 0.16, my + fw * 0.15], 15, 165,
              fill=(*INK, 255), width=ow)

    # ---- ghost ----
    if p['ghost']:
        gy = hy - head_r * 0.92 + p['ghost_bob'] * head_r * 0.05
        gx = hx - head_r * 0.40
        gw, gh = head_r * 0.235, head_r * 0.25
        d.rounded_rectangle([gx - gw, gy - gh * 0.80, gx + gw, gy + gh * 0.45], radius=gw * 1.0,
                            fill=(*GHOST, 255), outline=(*GHOST_DK, 255), width=ow)
        for side in (-1, 1):
            d.polygon([(gx + side * gw * 0.72, gy - gh * 0.30),
                       (gx + side * gw * 1.45, gy - gh * 0.42),
                       (gx + side * gw * 1.18, gy + gh * 0.18),
                       (gx + side * gw * 0.62, gy + gh * 0.02)],
                      fill=(*GHOST, 255), outline=(*GHOST_DK, 255))
        for k in range(3):
            bx = gx - gw + (k + 0.5) * (2 * gw / 3)
            _ell(d, (bx - gw * 0.30, gy + gh * 0.18), (bx + gw * 0.30, gy + gh * 0.62), fill=(*GHOST, 255))
        for side in (-1, 1):
            exx = gx + side * gw * 0.40
            _ell(d, (exx - gw * 0.16, gy - gh * 0.26), (exx + gw * 0.16, gy + gh * 0.02), fill=(*GHOST_EYE, 255))

    # ---- held prop (drawn after the body so the paws read as holding it) ----
    if prop:
        from props import draw_prop
        spec, dx, dy, ps, pt = prop
        pcx = hx + dx * head_r * SS
        pcy = hy + dy * head_r * SS - (p.get('prop_lift', 0.0) or 0) * head_r * 0.10 * SS
        draw_prop(d, spec, pcx, pcy, ps * head_r * SS, pt)

    # ---- fx ----
    if p['sweat'] > 0.01:
        s = p['sweat']
        sx, sy = hx + head_r * 0.80, hy - head_r * 0.50
        w = head_r * 0.11 * s
        d.polygon([(sx, sy - w * 1.6), (sx - w, sy + w * 0.5), (sx + w, sy + w * 0.5)],
                  fill=(150, 206, 240, 235))
    if p['anger'] > 0.01:
        a = p['anger']
        ax, ay = hx + head_r * 0.58, hy - head_r * 0.66
        w = head_r * 0.085 * a
        for k in range(2):
            d.line([(ax - w, ay - w + k * w * 1.7), (ax + w, ay + w * 0.7 + k * w * 1.7)],
                   fill=(226, 66, 66, 255), width=max(2, int(ow * 1.2 * a)))
            d.line([(ax + w, ay - w + k * w * 1.7), (ax - w, ay + w * 0.7 + k * w * 1.7)],
                   fill=(226, 66, 66, 255), width=max(2, int(ow * 1.2 * a)))
    if p['sparkle'] > 0.01:
        s = p['sparkle']
        for k, (dx, dy) in enumerate(((-1.30, -0.70), (1.34, -0.24), (0.05, -1.42), (-1.02, 0.62))):
            sx, sy = hx + dx * head_r, hy + dy * head_r
            rr = head_r * 0.105 * s * (0.62 + 0.38 * (k % 2))
            d.polygon([(sx, sy - rr), (sx + rr * 0.30, sy - rr * 0.30), (sx + rr, sy),
                       (sx + rr * 0.30, sy + rr * 0.30), (sx, sy + rr),
                       (sx - rr * 0.30, sy + rr * 0.30), (sx - rr, sy),
                       (sx - rr * 0.30, sy - rr * 0.30)], fill=(255, 212, 92, 245))
    if p['zzz'] > 0.01:
        z = p['zzz']
        for k in range(3):
            t = (z + k * 0.34) % 1.0
            zx = hx + head_r * (0.72 + 0.42 * t)
            zy = hy - head_r * (0.30 + 1.20 * t)
            fs = head_r * (0.075 + 0.05 * t)
            al = int(235 * (1 - t))
            d.line([(zx - fs, zy - fs), (zx + fs, zy - fs), (zx - fs, zy + fs), (zx + fs, zy + fs)],
                   fill=(120, 150, 210, al), width=max(2, int(ow * 0.9)))
    if p['note'] > 0.01:
        n = p['note']
        for k in range(2):
            t = (n + k * 0.5) % 1.0
            nx = hx + head_r * (1.02 + 0.30 * t) * (1 if k == 0 else -1)
            ny = hy - head_r * (0.10 + 1.0 * t)
            al = int(235 * (1 - t))
            _ell(d, (nx - head_r * 0.075, ny - head_r * 0.055),
                 (nx + head_r * 0.075, ny + head_r * 0.095), fill=(96, 132, 214, al))
            d.line([(nx + head_r * 0.070, ny), (nx + head_r * 0.070, ny - head_r * 0.22)],
                   fill=(96, 132, 214, al), width=ow)
    return img.resize((W, H), Image.LANCZOS)
