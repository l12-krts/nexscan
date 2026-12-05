#!/usr/bin/env python3
"""Jitter of the live detector on a static camera (noise + exposure flicker).

  python3 jitter.py --bin ./live_bench --scenes out/a [--frames 12]

Reports, per scene, the frame-to-frame corner movement (% of frame diagonal)
and how often the result flips between different quads.
"""
import argparse, glob, json, math, os, subprocess, tempfile
import numpy as np
from PIL import Image


def frames(jpg, n, rng, tmp):
    base = np.asarray(Image.open(jpg).convert('RGB').resize((480, 640)), np.float32)
    paths = []
    for i in range(n):
        f = base * rng.uniform(0.95, 1.05) + rng.normal(0, 3.5, base.shape)
        p = os.path.join(tmp, f'f{i}.ppm')
        Image.fromarray(np.clip(f, 0, 255).astype(np.uint8)).save(p)
        paths.append(p)
    return paths


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--bin', required=True)
    ap.add_argument('--scenes', nargs='+', required=True)
    ap.add_argument('--frames', type=int, default=12)
    a = ap.parse_args()
    rng = np.random.default_rng(7)
    rows = {0: [], 1: []}
    for d in a.scenes:
        for jf in sorted(glob.glob(os.path.join(d, 's*.json'))):
            gt = json.load(open(jf))
            with tempfile.TemporaryDirectory() as tmp:
                fs = frames(jf[:-5] + '.jpg', a.frames, rng, tmp)
                for prior in (0, 1):
                    out = subprocess.run([a.bin, str(prior)] + fs, capture_output=True, text=True).stdout.split('\n')
                    pts = [list(map(float, l.split()[1:])) for l in out if l.startswith('1')]
                    if len(pts) < 2:
                        rows[prior].append((float('nan'), 1.0))
                        continue
                    P = np.array(pts).reshape(len(pts), 4, 2) * np.array([3, 4]) / 5  # frame diag = 1
                    step = np.linalg.norm(np.diff(P, axis=0), axis=2).max(axis=1)
                    rows[prior].append((float(np.median(step)) * 100, float((step > 0.02).mean())))
                    if (step > 0.02).any():
                        print('hop', prior, gt['name'], d.split('/')[-1], gt['kind'], gt['background'], np.round(step*100, 1).tolist())
    for prior in (0, 1):
        r = np.array(rows[prior])
        print(f"prior={prior}: median frame-to-frame corner move {np.nanmedian(r[:,0]):.3f}%  "
              f"p90 {np.nanpercentile(r[:,0], 90):.3f}%  hop rate {np.mean(r[:,1])*100:.1f}%")


if __name__ == '__main__':
    main()
