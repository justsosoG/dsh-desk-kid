"""Motion templates + the table that gives all 115 original action names a new animation.

Each template is a pure function of the loop phase t (0..1) returning pose overrides, so
every clip loops seamlessly. The action table maps the shipped file names onto templates,
parameters and props — the names are what the rest of the plugin already uses (random
actions, the right-click menu, work-state cues, visiting), so nothing downstream changes.
"""
import math

TAU = math.pi * 2


def _s(cycles, t, phase=0.0):
    return math.sin(TAU * cycles * t + phase)


def _c(cycles, t, phase=0.0):
    return math.cos(TAU * cycles * t + phase)


def _blink(t, at=(0.34, 0.78), width=0.035):
    """Return eye openness with a couple of quick blinks per loop."""
    e = 1.0
    for a in at:
        d = abs(((t - a + 0.5) % 1.0) - 0.5)
        if d < width:
            e = min(e, max(0.05, d / width))
    return e


# ------------------------------------------------------------------ templates
def idle(t, p):
    return dict(squash=1.0 + 0.022 * _s(p.get('cycles', 1.3), t),
                head_dy=1.6 * _s(1.3, t, 1.0), rot=0.02 * _s(0.9, t),
                ghost_bob=_s(1.3, t, 0.6), eye=_blink(t),
                arm_l=0.03 * _s(1.1, t), arm_r=-0.03 * _s(1.1, t, 0.7))


def breathe(t, p):
    return dict(squash=1.0 + 0.03 * _s(1.0, t), head_dy=2.2 * _s(1.0, t, 0.8),
                ghost_bob=_s(1.0, t, 0.4), eye=_blink(t, (0.3, 0.72)))


def bounce(t, p):
    c = p.get('cycles', 3)
    hop = max(0.0, _s(c, t))
    land = max(0.0, -_s(c, t, 0.5))
    return dict(feet_off=-38 * hop * p.get('height', 1.0),
                squash=1.0 + 0.16 * land - 0.10 * hop,
                arm_l=0.55 * hop - 0.2 * land, arm_r=-0.55 * hop + 0.2 * land,
                arm_l_spread=0.4 * hop, arm_r_spread=0.4 * hop,
                leg_l=hop * 0.5, leg_r=hop * 0.4, ghost_bob=-hop,
                eye=_blink(t, (0.1, 0.6)), mouth='grin' if hop > 0.4 else 'smile')


def wave(t, p):
    c = p.get('cycles', 5)
    a = max(0.0, _s(c, t))
    return dict(arm_r=0.95 + 0.30 * _s(c, t), arm_r_spread=0.35,
                rot=-0.03 * _s(c, t), head_dx=2.0 * _s(c, t),
                squash=1.0 + 0.02 * _s(2 * c, t), eye=_blink(t, (0.55,)),
                mouth='grin', ghost_bob=_s(c, t, 1.0))


def sway(t, p):
    c = p.get('cycles', 3)
    v = _s(c, t)
    return dict(rot=0.10 * v * p.get('amp', 1.0), head_dx=6 * v,
                arm_l=0.35 + 0.35 * v, arm_r=0.35 - 0.35 * v,
                arm_l_spread=0.25, arm_r_spread=0.25,
                squash=1.0 + 0.03 * abs(v), ghost_bob=v, eye=_blink(t, (0.4, 0.86)),
                mouth='smile', note=0.0 if not p.get('music') else (t * 2) % 1.0)


def dance(t, p):
    c = p.get('cycles', 4)
    v = _s(c, t)
    hop = max(0.0, _s(2 * c, t))
    return dict(rot=0.14 * v, feet_off=-16 * hop, head_dx=7 * v, head_dy=-3 * hop,
                arm_l=0.7 + 0.5 * v, arm_r=0.7 - 0.5 * v, arm_l_spread=0.5, arm_r_spread=0.5,
                leg_l=hop * 0.6, leg_r=hop * 0.5, squash=1.0 + 0.06 * _s(c, t, 1.5),
                ghost_bob=-hop, mouth='grin', eye=_blink(t, (0.5,)), sparkle=0.5 + 0.5 * v,
                note=(t * 3) % 1.0 if p.get('music') else 0.0)


def eat(t, p):
    bites = p.get('bites', 5)
    ph = (t * bites) % 1.0
    open_ = max(0.0, math.sin(math.pi * min(1.0, ph * 1.6)))
    lift = 0.55 + 0.45 * math.sin(TAU * ph - math.pi / 2)
    return dict(arm_r=1.15 * lift, arm_r_spread=-0.30, arm_l=0.35, arm_l_spread=0.10,
                head_dy=2.5 * lift, squash=1.0 + 0.03 * lift,
                mouth='open', mouth_open=0.25 + 0.75 * open_, eye=_blink(t, (0.2, 0.62)),
                blush=0.7, ghost_bob=lift * 0.6,
                prop_dx=0.0, prop_dy=0.0, prop_lift=lift)


def drink(t, p):
    c = p.get('cycles', 2)
    lift = max(0.0, _s(c, t))
    return dict(arm_l=0.7 * lift, arm_r=0.7 * lift, arm_l_spread=0.2, arm_r_spread=0.2,
                head_dy=-4 * lift, head_rot=-0.10 * lift, mouth='o', mouth_open=0.55 * lift,
                eye=_blink(t, (0.45,)), squash=1.0 + 0.04 * lift, prop_lift=lift)


def yawn(t, p):
    a = min(1.0, t / 0.42) if t < 0.5 else max(0.0, 1.0 - (t - 0.5) / 0.30)
    open_ = a ** 0.7
    return dict(mouth='open', mouth_open=0.95 * open_, eye=max(0.05, 1.0 - 1.1 * open_),
                arm_l=0.75 * open_, arm_r=0.75 * open_, arm_l_spread=0.55, arm_r_spread=0.55,
                squash=1.0 - 0.07 * open_, head_dy=-3 * open_, brow=0.5 * open_,
                blush=0.8, ghost_bob=open_ * 0.8)


def sleep(t, p):
    br = _s(0.8, t)
    return dict(squash=1.16 + 0.02 * br, feet_off=2, head_dy=9 + 2 * br, head_rot=0.10,
                eye=0.05, mouth='flat', arm_l=-0.18, arm_r=0.18, arm_l_spread=0.1, arm_r_spread=0.1,
                blush=0.9, zzz=(t * 1.2) % 1.0, ghost_bob=br, rot=0.02 * br)


def shock(t, p):
    if t < 0.12:
        k = t / 0.12
        return dict(squash=1.0 + 0.14 * k, head_dy=4 * k, arm_l=-0.2 * k, arm_r=-0.2 * k, eye=1.0)
    u = min(1.0, (t - 0.12) / 0.20)
    hop = math.sin(math.pi * u)
    back = max(0.0, (t - 0.55) / 0.45)
    return dict(feet_off=-46 * hop, squash=1.0 - 0.14 * hop + 0.10 * back,
                arm_l=0.85 * hop, arm_r=0.85 * hop, arm_l_spread=0.7 * hop, arm_r_spread=0.7 * hop,
                eye=1.0, mouth='o', mouth_open=0.85 * hop + 0.2, sweat=hop,
                head_dy=-4 * hop, ghost_bob=-1.4 * hop, leg_l=hop, leg_r=hop,
                blush=0.3 + 0.4 * back)


def spin(t, p):
    c = p.get('cycles', 1)
    a = TAU * c * t
    return dict(rot=0.0, head_rot=0.0, squash=1.0 + 0.05 * math.cos(a),
                arm_l=0.55, arm_r=0.55, arm_l_spread=0.85, arm_r_spread=0.85,
                feet_off=-6 * abs(math.sin(a)), eye=_blink(t, (0.5,)), mouth='smile',
                ghost_bob=math.sin(a), spin=a)


def walk(t, p):
    c = p.get('cycles', 6)
    v = _s(c, t)
    hop = abs(_s(c, t))
    return dict(feet_off=-7 * hop, squash=1.0 + 0.045 * _s(2 * c, t),
                arm_l=0.42 * v, arm_r=-0.42 * v, arm_l_spread=0.12, arm_r_spread=0.12,
                leg_l=max(0.0, v), leg_r=max(0.0, -v), rot=0.03 * _s(c / 2, t),
                head_dx=3 * v, eye=_blink(t, (0.3, 0.75)), mouth='smile', ghost_bob=-hop)


def run(t, p):
    c = p.get('cycles', 10)
    v = _s(c, t)
    hop = abs(_s(c, t))
    return dict(feet_off=-16 * hop, squash=1.0 + 0.07 * _s(2 * c, t), rot=0.10,
                arm_l=0.75 * v, arm_r=-0.75 * v, arm_l_spread=0.4, arm_r_spread=0.4,
                leg_l=max(0.0, v) * 1.5, leg_r=max(0.0, -v) * 1.5, head_dx=4 * v,
                mouth='open', mouth_open=0.35, sweat=0.5 + 0.5 * v, eye=1.0, ghost_bob=-hop * 1.4)


def think(t, p):
    v = _s(0.8, t)
    return dict(head_dx=5 * v, head_rot=0.06 * v, rot=0.02 * v, arm_r=0.72, arm_r_spread=0.05,
                arm_l=-0.1, look=(0.35 * v - 0.2, -0.45), mouth='flat', brow=0.55,
                eye=_blink(t, (0.25, 0.6, 0.9)), squash=1.0 + 0.015 * v, ghost_bob=v * 0.6)


def angry(t, p):
    v = _s(5, t)
    return dict(squash=1.10 + 0.03 * v, rot=0.02 * v, arm_l=-0.42, arm_r=-0.42,
                arm_l_spread=0.35, arm_r_spread=0.35, brow=-1.0, mouth='flat',
                anger=0.7 + 0.3 * v, eye=0.85, blush=0.9, head_dy=3,
                leg_l=max(0.0, _s(2.5, t)) * 0.6)


def shy(t, p):
    v = _s(2.2, t)
    return dict(arm_l=0.18, arm_r=0.18, arm_l_spread=-0.35, arm_r_spread=-0.35,
                head_dy=4 + 1.4 * v, head_rot=0.05 * v, rot=0.03 * v,
                mouth='flat', eye=0.72, look=(0.0, 0.55), blush=1.0, sweat=0.35 + 0.25 * v,
                squash=1.05 + 0.02 * v, ghost_bob=v * 0.5)


def stretch(t, p):
    a = min(1.0, t / 0.40) if t < 0.55 else max(0.0, 1.0 - (t - 0.55) / 0.35)
    e = a ** 0.8
    return dict(arm_l=1.05 * e, arm_r=1.05 * e, arm_l_spread=0.45 * e, arm_r_spread=0.45 * e,
                squash=1.0 - 0.13 * e, head_dy=-7 * e, mouth='open', mouth_open=0.45 * e,
                eye=max(0.1, 1.0 - 0.8 * e), brow=0.4 * e, ghost_bob=-e, feet_off=-3 * e)


def clap(t, p):
    c = p.get('cycles', 6)
    v = max(0.0, _s(c, t))
    return dict(arm_l=0.55 + 0.35 * v, arm_r=0.55 + 0.35 * v,
                arm_l_spread=0.55 - 0.55 * v, arm_r_spread=0.55 - 0.55 * v,
                squash=1.0 + 0.04 * v, head_dy=-2 * v, mouth='grin', eye=_blink(t, (0.4,)),
                sparkle=v, ghost_bob=v)


def pat(t, p):
    c = p.get('cycles', 4)
    v = max(0.0, _s(c, t))
    return dict(arm_r=0.20 + 0.30 * v, arm_r_spread=0.55, arm_l=0.1, head_dy=2 + 2 * v,
                mouth='smile', eye=_blink(t, (0.35, 0.8)), squash=1.04 - 0.02 * v,
                blush=0.6, prop_dy=3 * v, ghost_bob=v * 0.5)


def blow(t, p):
    c = p.get('cycles', 2)
    v = max(0.0, _s(c, t))
    return dict(mouth='o', mouth_open=0.55 + 0.4 * v, arm_l=0.30, arm_r=0.30,
                arm_l_spread=0.25, arm_r_spread=0.25, head_dy=-1.5 * v,
                eye=_blink(t, (0.5,)), squash=1.0 + 0.02 * v, prop_dx=10 * v, ghost_bob=v * 0.4)


def peek(t, p):
    c = p.get('cycles', 2)
    v = _s(c, t)
    return dict(head_dx=12 * v, rot=0.06 * v, arm_l=0.45 * max(0.0, v), arm_r=0.45 * max(0.0, -v),
                arm_l_spread=0.3, arm_r_spread=0.3, eye=1.0, look=(0.5 * v, -0.1),
                mouth='smile', squash=1.0 + 0.03 * abs(v), ghost_bob=v)


def type_(t, p):
    c = p.get('cycles', 12)
    v = _s(c, t)
    return dict(arm_l=0.42 + 0.10 * v, arm_r=0.42 - 0.10 * v, arm_l_spread=-0.15, arm_r_spread=-0.15,
                head_dy=4 + 1.2 * v, look=(0.0, 0.35), mouth='flat', eye=_blink(t, (0.3, 0.72)),
                squash=1.0 + 0.012 * _s(2, t), brow=0.1, ghost_bob=v * 0.3)


def wipe(t, p):
    c = p.get('cycles', 3)
    a = TAU * c * t
    return dict(arm_r=0.62, arm_r_spread=0.55, head_dx=4 * math.cos(a),
                arm_l=-0.15, mouth='smile', eye=_blink(t, (0.45,)),
                squash=1.0 + 0.03 * math.sin(a), rot=0.03 * math.cos(a),
                prop_dx=14 * math.cos(a), prop_dy=6 * math.sin(a), ghost_bob=math.sin(a))


def throw(t, p):
    c = p.get('cycles', 2)
    ph = (t * c) % 1.0
    wind = max(0.0, math.sin(math.pi * min(1.0, ph * 2)))
    fly = max(0.0, (ph - 0.5) * 2)
    return dict(arm_r=0.2 + 0.9 * wind - 0.5 * fly, arm_r_spread=0.4 + 0.4 * fly,
                arm_l=-0.2 - 0.3 * wind, rot=-0.06 * wind + 0.05 * fly,
                squash=1.0 + 0.06 * wind - 0.05 * fly, mouth='grin' if fly > 0.2 else 'smile',
                eye=_blink(t, (0.5,)), prop_dx=70 * fly, prop_dy=-55 * fly + 90 * fly * fly,
                prop_scale=1.0 - 0.35 * fly, ghost_bob=-fly)


def catch(t, p):
    c = p.get('cycles', 3)
    ph = (t * c) % 1.0
    reach = max(0.0, math.sin(math.pi * ph))
    return dict(arm_l=0.75 * reach, arm_r=0.75 * reach, arm_l_spread=0.6 * reach, arm_r_spread=0.6 * reach,
                feet_off=-10 * reach, squash=1.0 - 0.06 * reach, eye=1.0, mouth='grin',
                prop_dy=-40 * reach, prop_scale=1.0 + 0.15 * reach, ghost_bob=-reach)


def hold(t, p):
    v = _s(1.4, t)
    return dict(arm_l=0.42 + 0.06 * v, arm_r=0.42 - 0.06 * v, arm_l_spread=-0.10, arm_r_spread=-0.10,
                head_dy=2 * v, squash=1.0 + 0.02 * v, mouth=p.get('mouth', 'smile'),
                eye=_blink(t, (0.28, 0.7)), ghost_bob=v * 0.7, sparkle=p.get('sparkle', 0.0),
                prop_dy=3 * v)


def curtsy(t, p):
    c = p.get('cycles', 1.5)
    a = max(0.0, math.sin(math.pi * ((t * c) % 1.0)))
    return dict(squash=1.0 + 0.22 * a, feet_off=2 * a, head_dy=10 * a, head_rot=0.08 * a,
                arm_l=0.35 * a, arm_r=0.35 * a, arm_l_spread=0.8 * a, arm_r_spread=0.8 * a,
                mouth='smile', eye=max(0.1, 1.0 - 0.7 * a), blush=0.85, ghost_bob=a * 0.8)


def floaty(t, p):
    v = _s(1.1, t)
    return dict(feet_off=-22 - 12 * v, squash=1.0 + 0.03 * v, rot=0.05 * v,
                arm_l=0.30 * v, arm_r=-0.30 * v, arm_l_spread=0.5, arm_r_spread=0.5,
                leg_l=0.25 + 0.2 * v, leg_r=0.2 - 0.2 * v, head_dy=-3 * v,
                mouth='smile', eye=_blink(t, (0.35, 0.8)), ghost_bob=v)


def count(t, p):
    c = p.get('cycles', 4)
    v = max(0.0, _s(c, t))
    return dict(arm_r=0.55 + 0.25 * v, arm_r_spread=0.25, arm_l=0.45, arm_l_spread=0.2,
                head_dy=2 * v, look=(0.0, 0.4), mouth='flat', brow=0.25,
                eye=_blink(t, (0.4,)), squash=1.0 + 0.02 * v, prop_dy=-6 * v, ghost_bob=v * 0.4)


def squat(t, p):
    c = p.get('cycles', 2.4)
    a = max(0.0, math.sin(math.pi * ((t * c) % 1.0)))
    return dict(squash=1.0 + 0.30 * a, feet_off=6 * a, head_dy=12 * a,
                arm_l=-0.30 * a, arm_r=-0.30 * a, arm_l_spread=0.5 * a, arm_r_spread=0.5 * a,
                mouth='grin' if a > 0.6 else 'smile', eye=_blink(t, (0.5,)),
                ghost_bob=a * 0.9, blush=0.7)


def settle(t, p):
    """Sinking down into sleep: the longer clip that ends in the sleeping pose."""
    a = min(1.0, t / 0.75) ** 0.8
    return dict(squash=1.0 + 0.16 * a, feet_off=2 * a, head_dy=9 * a, head_rot=0.10 * a,
                eye=max(0.05, 1.0 - 1.15 * a), mouth='flat' if a > 0.5 else 'smile',
                arm_l=-0.18 * a, arm_r=0.18 * a, blush=0.5 + 0.4 * a,
                ghost_bob=(1 - a) * 0.6, zzz=a * 0.4)


def doze(t, p):
    # nodding off, then jerking awake twice per loop
    if t < 0.62:
        return sleep(t / 0.62 * 0.6, p)
    u = (t - 0.62) / 0.38
    jolt = math.sin(math.pi * min(1.0, u * 2)) if u < 0.5 else max(0.0, 1.0 - (u - 0.5) * 2)
    return dict(feet_off=-30 * jolt, squash=1.0 - 0.10 * jolt + 0.10 * (1 - jolt),
                eye=0.05 + 0.95 * jolt, mouth='o', mouth_open=0.7 * jolt,
                arm_l=0.7 * jolt, arm_r=0.7 * jolt, arm_l_spread=0.6 * jolt, arm_r_spread=0.6 * jolt,
                sweat=jolt, head_dy=6 * (1 - jolt), ghost_bob=-jolt, zzz=0.0)


TEMPLATES = dict(idle=idle, squat=squat, doze=doze, settle=settle, breathe=breathe, bounce=bounce, wave=wave, sway=sway, dance=dance,
                 eat=eat, drink=drink, yawn=yawn, sleep=sleep, shock=shock, spin=spin, walk=walk,
                 run=run, think=think, angry=angry, shy=shy, stretch=stretch, clap=clap, pat=pat,
                 blow=blow, peek=peek, type=type_, wipe=wipe, throw=throw, catch=catch, hold=hold,
                 curtsy=curtsy, floaty=floaty, count=count)
