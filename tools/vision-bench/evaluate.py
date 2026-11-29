#!/usr/bin/env python3
"""
Score the Nexscan vision core against rendered ground truth.

  python3 evaluate.py --bench ./bench --scenes bench_out [--flat out_dir] [--overlay out_dir]

Metrics per scene (all relative to the page's diagonal in the photo):
  corner_err   max distance of a detected corner from the true corner
  grid_mean    mean distance between where the flattened page samples each
               of 21x21 document points and where that point really is
  grid_max     worst of those
  aspect_err   relative error of output width/height vs the real page
"""
import argparse
import glob
import json
import math
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np


def run(bench, ppm, focal, flat_out):
    args = [bench, ppm, str(focal)]
    if flat_out:
        args += [flat_out, "1"]
    out = subprocess.run(args, capture_output=True, text=True, timeout=120)
    if out.returncode != 0:
        return None
    return json.loads(out.stdout)


def score(gt, res):
    g = np.array(gt["grid"])  # [21][21][2]
    diag = math.hypot(*(np.array(gt["corners"][2]) - np.array(gt["corners"][0])))
    if not res or not res["found"]:
        return {"found": False}
    c = np.array(res["corners"])
    tc = np.array(gt["corners"])
    corner_err = float(np.max(np.linalg.norm(c - tc, axis=1))) / diag
    lc = np.array(res["live_corners"])
    live_err = float(np.max(np.linalg.norm(lc - tc, axis=1))) / diag if res["live_found"] else 1.0
    m = np.array(res["grid"])
    d = np.linalg.norm(m - g, axis=2) / diag
    true_aspect = 1.0 / gt["doc_aspect"]
    return {
        "found": True,
        "corner_err": corner_err,
        "live_err": live_err,
        "grid_mean": float(d.mean()),
        "grid_max": float(d.max()),
        "aspect_err": abs(res["aspect"] / true_aspect - 1),
        "curved": res["curved"],
        "ms_detect": res["ms_detect"],
        "ms_live": res["ms_live"],
    }


def overlay(gt, res, path_jpg, out_path):
    import cv2
    img = cv2.imread(path_jpg)
    tc = np.array(gt["corners"], np.int32)
    cv2.polylines(img, [tc.reshape(-1, 1, 2)], True, (0, 255, 0), 3)
    if res and res["found"]:
        for k, col in (("top", (0, 0, 255)), ("right", (255, 0, 255)), ("bottom", (0, 128, 255)), ("left", (255, 128, 0))):
            pts = np.array(res[k], np.int32).reshape(-1, 1, 2)
            cv2.polylines(img, [pts], False, col, 3)
        for p in res["corners"]:
            cv2.circle(img, (int(p[0]), int(p[1])), 10, (0, 0, 255), 2)
    cv2.imwrite(out_path, cv2.resize(img, (img.shape[1] // 2, img.shape[0] // 2)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bench", required=True)
    ap.add_argument("--scenes", required=True, nargs="+")
    ap.add_argument("--flat")
    ap.add_argument("--overlay")
    ap.add_argument("--no-focal", action="store_true", help="don't pass the true focal length")
    a = ap.parse_args()
    files = []
    for s in a.scenes:
        files += sorted(glob.glob(os.path.join(s, "s*.json")))
    for d in (a.flat, a.overlay):
        if d:
            os.makedirs(d, exist_ok=True)

    def job(jf):
        gt = json.load(open(jf))
        ppm = jf[:-5] + ".ppm"
        tag = os.path.basename(os.path.dirname(jf)) + "_" + gt["name"]
        flat = os.path.join(a.flat, tag + ".ppm") if a.flat else None
        res = run(a.bench, ppm, 0 if a.no_focal else gt["focal_px"], flat)
        sc = score(gt, res)
        if a.overlay:
            overlay(gt, res, jf[:-5] + ".jpg", os.path.join(a.overlay, tag + ".jpg"))
        return tag, gt, sc

    with ThreadPoolExecutor(4) as ex:
        rows = list(ex.map(job, files))

    by_kind = {}
    print(f"{'scene':<12}{'kind':<6}{'bg':<9}{'corner%':>8}{'live%':>7}{'gridμ%':>8}{'gridmax%':>9}{'aspect%':>8}{'ms':>6}")
    for tag, gt, sc in rows:
        k = gt["kind"]
        by_kind.setdefault(k, []).append(sc)
        if not sc["found"]:
            print(f"{tag:<12}{k:<6}{gt['background']:<9}   NOT FOUND")
            continue
        flag = " <--" if sc["grid_max"] > 0.02 or sc["corner_err"] > 0.01 else ""
        print(f"{tag:<12}{k:<6}{gt['background']:<9}{sc['corner_err']*100:8.2f}{sc['live_err']*100:7.2f}"
              f"{sc['grid_mean']*100:8.2f}{sc['grid_max']*100:9.2f}{sc['aspect_err']*100:8.2f}{sc['ms_detect']:6.0f}{flag}")
    print()
    allf = [s for _, _, s in rows if s["found"]]
    print(f"found {len(allf)}/{len(rows)}")
    for k, v in sorted(by_kind.items()):
        f = [s for s in v if s["found"]]
        if not f:
            print(f"{k:<6} none found")
            continue
        med = lambda key: np.median([s[key] for s in f]) * 100
        print(f"{k:<6} n={len(v):<3} found={len(f):<3} corner% med {med('corner_err'):.2f}  grid mean% med {med('grid_mean'):.2f}"
              f"  grid max% med {med('grid_max'):.2f}  aspect% med {med('aspect_err'):.2f}  live% med {med('live_err'):.2f}")
    good = [s for s in allf if s["grid_max"] < 0.02 and s["corner_err"] < 0.01]
    print(f"near-perfect (corner<1%, grid max<2%): {len(good)}/{len(rows)}")


if __name__ == "__main__":
    sys.exit(main())
