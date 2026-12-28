"""Vector props for the new kid.

Rather than hand-drawing 115 objects, props are built from a small set of shape recipes
(bowl, plate, ball, cube, box, stick, cone, flat, ring, bag, tool, fan, balloon, plant,
cloud, critter) parameterised by colour and size. Every action table entry picks a recipe
plus colours, which is how one file covers food, toys, instruments and festival objects.

All shapes are drawn at the caller's supersampled scale, centred on (cx, cy).
"""
import math

from PIL import ImageDraw

INK = (120, 88, 74)


def _ell(d, a, b, **kw):
    d.ellipse([a[0], a[1], b[0], b[1]], **kw)


def _rr(d, a, b, rad, **kw):
    d.rounded_rectangle([a[0], a[1], b[0], b[1]], radius=rad, **kw)


def bowl(d, cx, cy, s, fill=(248, 244, 236), food=(255, 196, 96), ink=INK, w=3):
    d.pieslice([cx - s, cy - s * 0.72, cx + s, cy + s * 0.86], 0, 180, fill=(*fill, 255), outline=(*ink, 255), width=w)
    _ell(d, (cx - s * 0.86, cy - s * 0.86), (cx + s * 0.86, cy - s * 0.42), fill=(*food, 255), outline=(*ink, 255), width=w)


def plate(d, cx, cy, s, fill=(250, 246, 238), top=(255, 170, 120), ink=INK, w=3):
    _ell(d, (cx - s, cy - s * 0.34), (cx + s, cy + s * 0.34), fill=(*fill, 255), outline=(*ink, 255), width=w)
    _ell(d, (cx - s * 0.62, cy - s * 0.40), (cx + s * 0.62, cy - s * 0.02), fill=(*top, 255), outline=(*ink, 255), width=w)


def ball(d, cx, cy, s, fill=(255, 150, 90), ink=INK, w=3, hi=(255, 255, 255, 170)):
    _ell(d, (cx - s, cy - s), (cx + s, cy + s), fill=(*fill, 255), outline=(*ink, 255), width=w)
    _ell(d, (cx - s * 0.55, cy - s * 0.62), (cx - s * 0.10, cy - s * 0.18), fill=hi)


def cube(d, cx, cy, s, fill=(96, 170, 240), side=(60, 130, 205), top=(150, 205, 250), ink=INK, w=3):
    k = s * 0.34
    d.polygon([(cx - s, cy - s * 0.5), (cx - s + k, cy - s), (cx + s + k, cy - s), (cx + s, cy - s * 0.5)],
              fill=(*top, 255), outline=(*ink, 255))
    d.polygon([(cx + s, cy - s * 0.5), (cx + s + k, cy - s), (cx + s + k, cy + s * 0.5), (cx + s, cy)],
              fill=(*side, 255), outline=(*ink, 255))
    d.rectangle([cx - s, cy - s * 0.5, cx + s, cy], fill=(*fill, 255), outline=(*ink, 255), width=w)


def box(d, cx, cy, s, fill=(240, 120, 140), ribbon=(255, 226, 120), ink=INK, w=3):
    _rr(d, (cx - s, cy - s * 0.8), (cx + s, cy + s * 0.9), s * 0.14, fill=(*fill, 255), outline=(*ink, 255), width=w)
    d.rectangle([cx - s * 0.14, cy - s * 0.8, cx + s * 0.14, cy + s * 0.9], fill=(*ribbon, 255))
    d.rectangle([cx - s, cy - s * 0.16, cx + s, cy + s * 0.12], fill=(*ribbon, 255))
    _ell(d, (cx - s * 0.5, cy - s * 1.25), (cx - s * 0.02, cy - s * 0.72), fill=(*ribbon, 255), outline=(*ink, 255), width=2)
    _ell(d, (cx + s * 0.02, cy - s * 1.25), (cx + s * 0.5, cy - s * 0.72), fill=(*ribbon, 255), outline=(*ink, 255), width=2)


def stick(d, cx, cy, s, fill=(236, 84, 74), ink=INK, w=3, count=3):
    d.line([(cx, cy + s * 1.5), (cx, cy - s * 0.4)], fill=(196, 156, 96, 255), width=max(2, int(s * 0.12)))
    for k in range(count):
        yy = cy - s * 0.3 - k * s * 0.62
        _ell(d, (cx - s * 0.46, yy - s * 0.42), (cx + s * 0.46, yy + s * 0.42), fill=(*fill, 255), outline=(*ink, 255), width=w)


def cone(d, cx, cy, s, fill=(255, 214, 150), scoop=(250, 150, 170), ink=INK, w=3):
    d.polygon([(cx - s * 0.6, cy - s * 0.1), (cx + s * 0.6, cy - s * 0.1), (cx, cy + s * 1.3)],
              fill=(*fill, 255), outline=(*ink, 255))
    _ell(d, (cx - s * 0.66, cy - s * 1.05), (cx + s * 0.66, cy + s * 0.15), fill=(*scoop, 255), outline=(*ink, 255), width=w)


def flat(d, cx, cy, s, fill=(252, 246, 230), ink=INK, w=3, mark=(224, 60, 58), rot=0.0):
    pts = []
    for ang in (0, 1, 2, 3):
        a = rot + ang * math.pi / 2 + math.pi / 4
        pts.append((cx + math.cos(a) * s * 1.05, cy + math.sin(a) * s * 1.15))
    d.polygon([pts[1], pts[2], pts[3], pts[0]], fill=(*fill, 255), outline=(*ink, 255))
    if mark:
        _ell(d, (cx - s * 0.22, cy - s * 0.22), (cx + s * 0.22, cy + s * 0.22), fill=(*mark, 255))


def ring(d, cx, cy, s, fill=(250, 236, 200), hole=(255, 255, 255, 0), ink=INK, w=3):
    _ell(d, (cx - s, cy - s * 0.86), (cx + s, cy + s * 0.86), fill=(*fill, 255), outline=(*ink, 255), width=w)
    _ell(d, (cx - s * 0.38, cy - s * 0.34), (cx + s * 0.38, cy + s * 0.34), fill=(255, 255, 255, 255), outline=(*ink, 255), width=2)


def bag(d, cx, cy, s, fill=(236, 186, 96), ink=INK, w=3):
    d.polygon([(cx - s * 0.85, cy - s * 0.5), (cx + s * 0.85, cy - s * 0.5),
               (cx + s * 0.62, cy + s * 0.95), (cx - s * 0.62, cy + s * 0.95)],
              fill=(*fill, 255), outline=(*ink, 255))
    d.arc([cx - s * 0.5, cy - s * 1.1, cx + s * 0.5, cy - s * 0.1], 180, 360, fill=(*ink, 255), width=max(2, w))


def tool(d, cx, cy, s, fill=(150, 190, 240), ink=INK, w=3, head=(250, 250, 250)):
    d.line([(cx - s * 0.2, cy + s * 1.1), (cx + s * 0.35, cy - s * 0.35)], fill=(*fill, 255), width=max(3, int(s * 0.22)))
    _rr(d, (cx + s * 0.12, cy - s * 0.95), (cx + s * 0.78, cy - s * 0.25), s * 0.16,
        fill=(*head, 255), outline=(*ink, 255), width=w)


def fan(d, cx, cy, s, fill=(250, 226, 170), ink=INK, w=3):
    d.pieslice([cx - s, cy - s, cx + s, cy + s], 200, 340, fill=(*fill, 255), outline=(*ink, 255))
    d.line([(cx, cy), (cx, cy + s * 1.15)], fill=(*ink, 255), width=max(2, int(s * 0.12)))


def balloon(d, cx, cy, s, inflate=1.0, fill=(240, 96, 120), ink=INK, w=3):
    rr = s * (0.55 + 0.75 * inflate)
    _ell(d, (cx - rr, cy - rr * 1.15), (cx + rr, cy + rr * 1.15), fill=(*fill, 255), outline=(*ink, 255), width=w)
    d.polygon([(cx - rr * 0.12, cy + rr * 1.05), (cx + rr * 0.12, cy + rr * 1.05), (cx, cy + rr * 1.35)],
              fill=(*fill, 255), outline=(*ink, 255))
    d.line([(cx, cy + rr * 1.3), (cx + rr * 0.25, cy + rr * 2.1)], fill=(*ink, 255), width=max(2, w))


def plant(d, cx, cy, s, petal=(250, 150, 190), stem=(110, 170, 100), ink=INK, w=3):
    d.line([(cx, cy + s * 1.2), (cx, cy - s * 0.1)], fill=(*stem, 255), width=max(2, int(s * 0.16)))
    for k in range(5):
        a = k * 2 * math.pi / 5
        _ell(d, (cx + math.cos(a) * s * 0.72 - s * 0.34, cy + math.sin(a) * s * 0.72 - s * 0.34),
             (cx + math.cos(a) * s * 0.72 + s * 0.34, cy + math.sin(a) * s * 0.72 + s * 0.34),
             fill=(*petal, 255), outline=(*ink, 255), width=2)
    _ell(d, (cx - s * 0.26, cy - s * 0.26), (cx + s * 0.26, cy + s * 0.26), fill=(255, 214, 96, 255), outline=(*ink, 255), width=2)


def cloud(d, cx, cy, s, fill=(250, 250, 252), ink=INK, w=2):
    for dx, dy, k in ((-0.55, 0.1, 0.55), (0.0, -0.15, 0.7), (0.55, 0.1, 0.5)):
        _ell(d, (cx + dx * s * 2 - k * s, cy + dy * s - k * s * 0.7),
             (cx + dx * s * 2 + k * s, cy + dy * s + k * s * 0.7), fill=(*fill, 255), outline=(*ink, 255), width=w)


def critter(d, cx, cy, s, fill=(150, 120, 200), ink=INK, w=3, ears=True):
    _ell(d, (cx - s * 0.8, cy - s * 0.6), (cx + s * 0.8, cy + s * 0.8), fill=(*fill, 255), outline=(*ink, 255), width=w)
    _ell(d, (cx - s * 0.55, cy - s * 1.2), (cx + s * 0.55, cy - s * 0.1), fill=(*fill, 255), outline=(*ink, 255), width=w)
    if ears:
        for side in (-1, 1):
            d.polygon([(cx + side * s * 0.42, cy - s * 1.05), (cx + side * s * 0.20, cy - s * 1.7),
                       (cx + side * s * 0.70, cy - s * 1.35)], fill=(*fill, 255), outline=(*ink, 255))
    for side in (-1, 1):
        _ell(d, (cx + side * s * 0.30 - s * 0.08, cy - s * 0.72), (cx + side * s * 0.30 + s * 0.08, cy - s * 0.52),
             fill=(40, 30, 30, 255))


def butterfly(d, cx, cy, s, fill=(250, 160, 200), ink=INK, w=2, flap=0.0):
    k = 0.55 + 0.45 * math.cos(flap * 2 * math.pi)
    for side in (-1, 1):
        _ell(d, (cx + (0 if side > 0 else -s * 1.1 * k), cy - s * 0.8),
             (cx + (s * 1.1 * k if side > 0 else 0), cy + s * 0.5), fill=(*fill, 255), outline=(*ink, 255), width=w)
    d.line([(cx, cy - s * 0.7), (cx, cy + s * 0.7)], fill=(90, 70, 70, 255), width=max(2, w))


def slice_(d, cx, cy, s, fill=(244, 96, 108), rind=(96, 176, 96), ink=INK, w=3, **kw):
    """A watermelon wedge: rind arc, pale inner band, red flesh, seeds."""
    d.pieslice([cx - s, cy - s, cx + s, cy + s * 1.1], 180, 360, fill=(*rind, 255), outline=(*ink, 255))
    d.pieslice([cx - s * 0.86, cy - s * 0.86, cx + s * 0.86, cy + s * 0.96], 180, 360,
               fill=(238, 246, 226, 255))
    d.pieslice([cx - s * 0.76, cy - s * 0.76, cx + s * 0.76, cy + s * 0.86], 180, 360, fill=(*fill, 255))
    for k in (-1, 0, 1):
        sx = cx + k * s * 0.40
        sy = cy - s * (0.30 if k == 0 else 0.14)
        d.ellipse([sx - s * 0.055, sy - s * 0.085, sx + s * 0.055, sy + s * 0.085], fill=(58, 44, 40, 255))


SHAPES = dict(slice=slice_, bowl=bowl, plate=plate, ball=ball, cube=cube, box=box, stick=stick, cone=cone,
              flat=flat, ring=ring, bag=bag, tool=tool, fan=fan, balloon=balloon, plant=plant,
              cloud=cloud, critter=critter, butterfly=butterfly)


def draw_prop(d, spec, cx, cy, s, t=0.0):
    """spec = (shape, kwargs). `t` is the loop phase for animated props."""
    shape, kw = spec
    kw = dict(kw)
    if shape == 'balloon':
        kw['inflate'] = 0.35 + 0.65 * abs(math.sin(t * math.pi * 2))
    if shape == 'butterfly':
        kw['flap'] = (t * 6) % 1.0
    fn = SHAPES.get(shape, ball)
    fn(d, cx, cy, s, **kw)
