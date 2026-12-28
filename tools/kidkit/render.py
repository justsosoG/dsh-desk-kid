#!/usr/bin/env python3
"""Render the new kid's action pack: 115 transparent VP9 clips, drawn from scratch.

    python3 tools/kidkit/render.py --preview 吃西瓜 轻快摇摆舞      # contact sheets
    python3 tools/kidkit/render.py                                  # the whole pack

Frame counts and the frame rate are read from the original clips so every downstream
timing constant in the plugin (action length, sleep transitions) keeps working.
"""
import argparse
import json
import math
import os
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)

import motion      # noqa: E402
import props       # noqa: E402
from actions import ACTIONS  # noqa: E402
from character import default_pose, draw_kid  # noqa: E402

SRC_DIR = os.path.join(ROOT, 'assets', 'actions')
DST_DIR = os.path.join(ROOT, 'assets', 'actions-yoyo')
SIZE = (640, 360)
FEET = 330.0
HEAD_R = 88.0

# Where a held prop sits relative to the head centre, per shape.
PROP_ANCHOR = {
    'balloon': (0.95, -1.55, 0.52), 'kite': (1.15, -1.75, 0.5), 'plant': (1.05, -0.15, 0.42),
    'butterfly': (1.15, -1.05, 0.4), 'cloud': (-1.15, -1.15, 0.5), 'fan': (1.05, 0.05, 0.42),
    'critter': (-0.05, 1.15, 0.5), 'box': (0.0, 1.05, 0.5), 'bag': (1.0, 0.55, 0.42),
    'stick': (0.95, -0.15, 0.34), 'tool': (0.86, 0.30, 0.36), 'flat': (0.92, 0.42, 0.40),
    'cone': (0.0, 1.02, 0.46), 'ring': (0.0, 1.05, 0.42), 'cube': (0.0, 1.02, 0.44),
    'ball': (0.0, 1.02, 0.44), 'bowl': (0.0, 1.00, 0.56), 'plate': (0.0, 1.02, 0.58),
}


def pose_for(name, t):
    tpl, params, prop = ACTIONS[name]
    fn = motion.TEMPLATES[tpl]
    over = fn(t, params or {}) or {}
    pose = default_pose(**over)
    pose['feet'] = FEET + float(over.get('feet_off', 0.0))
    spec = None
    if prop:
        shape, kw = prop
        dx, dy, ps = PROP_ANCHOR.get(shape, (0.0, 1.05, 0.46))
        dx += float(over.get('prop_dx', 0.0)) / 88.0
        dy += float(over.get('prop_dy', 0.0)) / 88.0
        ps *= float(over.get('prop_scale', 1.0))
        spec = ((shape, kw), dx, dy, ps * (pose['r'] / HEAD_R) * HEAD_R / 88.0, t)
    return pose, spec


def render_clip(name, frames, fps, out):
    """Frames are piped straight into the encoder: no 200MB temp file per clip."""
    w, h = SIZE
    enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba',
                            '-s', f'{w}x{h}', '-r', f'{fps:.6f}', '-i', '-',
                            '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0',
                            '-crf', str(int(os.environ.get('KID_CRF', '42'))), '-deadline', 'good',
                            '-cpu-used', '4', '-row-mt', '1', '-auto-alt-ref', '0', out],
                           stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        for i in range(frames):
            pose, spec = pose_for(name, i / frames)
            img = np.asarray(draw_kid(pose, SIZE, prop=spec), dtype=np.uint8)
            enc.stdin.write(img.tobytes())
        enc.stdin.close()
        err = enc.stderr.read().decode(errors='ignore')
        code = enc.wait()
    except BrokenPipeError:
        code, err = -1, enc.stderr.read().decode(errors='ignore')
    if code != 0:
        return (name, f'encode-failed rc={code}: {err[-200:]}')
    return (name, 'ok')


def clip_meta(name):
    """Frame count + rate straight from the original so timings stay compatible."""
    src = os.path.join(SRC_DIR, name)
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-count_frames',
                          '-show_entries', 'stream=nb_read_frames,r_frame_rate',
                          '-of', 'default=noprint_wrappers=1', src],
                         capture_output=True, text=True, check=True).stdout
    kv = dict(l.split('=', 1) for l in out.strip().splitlines() if '=' in l)
    num, den = (kv.get('r_frame_rate', '24/1')).split('/')
    fps = (int(num) / int(den)) or 24.0
    frames = int(kv.get('nb_read_frames') or 0) or int(round(10.0 * fps))
    return frames, fps


def preview(names, out='/tmp/kid_preview.png', per=6):
    tiles = []
    for name in names:
        frames, fps = clip_meta(name)
        for k in range(per):
            t = k / per
            pose, spec = pose_for(name, t)
            img = draw_kid(pose, SIZE, prop=spec)
            bg = Image.new('RGBA', img.size, (255, 0, 255, 255))
            bg.alpha_composite(img)
            tiles.append(bg.convert('RGB').crop((180, 20, 470, 350)).resize((132, 154)))
    cols = per
    rows = (len(tiles) + cols - 1) // cols
    sheet = Image.new('RGB', (132 * cols + 10 * (cols - 1), 154 * rows + 12 * (rows - 1)), (24, 24, 30))
    for i, t in enumerate(tiles):
        sheet.paste(t, ((i % cols) * 142, (i // cols) * 166))
    sheet.save(out)
    return out


def _work(job):
    """Module-level worker: ProcessPoolExecutor has to be able to pickle this."""
    name, force = job
    dst = os.path.join(DST_DIR, name)
    if not force and os.path.exists(dst) and os.path.getsize(dst) > 1024:
        return (name, 'skip')
    frames, fps = clip_meta(name)
    return render_clip(name, frames, fps, dst)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--preview', nargs='*', help='clip names (without .webm) to sheet-render')
    ap.add_argument('--only', nargs='*', help='render just these clips')
    ap.add_argument('--workers', type=int, default=max(1, (os.cpu_count() or 4) // 2))
    ap.add_argument('--force', action='store_true')
    args = ap.parse_args()
    if args.preview:
        names = [n if n.endswith('.webm') else n + '.webm' for n in args.preview]
        print(preview(names))
        return 0
    os.makedirs(DST_DIR, exist_ok=True)
    shutil_manifest = os.path.join(DST_DIR, 'index.json')
    if not os.path.exists(shutil_manifest):
        import shutil
        shutil.copyfile(os.path.join(SRC_DIR, 'index.json'), shutil_manifest)
    names = [n if n.endswith('.webm') else n + '.webm' for n in args.only] if args.only else sorted(ACTIONS)
    missing = [n for n in names if n not in ACTIONS]
    if missing:
        print('no action entry for:', missing)
        return 1
    print(f'{len(names)} clips -> {DST_DIR}', flush=True)
    done = fails = 0
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        for name, status in pool.map(_work, [(n, args.force) for n in names]):
            if status in ('ok', 'skip'):
                done += 1
            else:
                fails += 1
                print(f'  FAIL {name}: {status}', flush=True)
            if (done + fails) % 10 == 0:
                print(f'  [{done + fails}/{len(names)}] {name}', flush=True)
    print(f'done: {done} ok, {fails} failed', flush=True)
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
