#!/usr/bin/env python3
"""
Synthetic document-scene renderer with exact ground truth, used to benchmark
the Nexscan C++ vision core (modules/nexscan-native/cpp).

Each scene is a printed page (text, headings, tables, Greek + Latin words)
laid on a 3D surface (flat, curled, bent, open book), photographed by a
pinhole camera at a random pose over a random background, with lighting,
shadows, noise, blur and JPEG compression.

Outputs per scene (in --out):
  sNNN.jpg / sNNN.ppm   the photo (ppm so the C++ harness needs no decoder)
  sNNN.json             ground truth: corners, and a UxV grid mapping
                        document coordinates (u,v in [0,1]) to image pixels
  docs/sNNN.png         the flat source document (for visual comparison)

Usage: python3 render_scenes.py --out bench_out --count 60 --seed 1
"""
import argparse
import json
import math
import os

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

FONT_DIRS = [
    "/usr/share/fonts/truetype/dejavu",
    "/usr/share/fonts/truetype/liberation",
    "/usr/share/fonts/truetype/freefont",
    "/usr/share/fonts/truetype/crosextra",
]

LATIN = (
    "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor "
    "incididunt labore dolore magna aliqua invoice total amount payment due date "
    "account number reference customer address street city scan document page "
    "contract agreement signature section paragraph summary report quarterly"
).split()
GREEK = (
    "καλημέρα έγγραφο σελίδα σύνολο ποσό πληρωμή ημερομηνία λογαριασμός διεύθυνση "
    "συμβόλαιο υπογραφή παράγραφος περίληψη αναφορά πελάτης οδός πόλη"
).split()


def fonts():
    out = []
    for d in FONT_DIRS:
        if os.path.isdir(d):
            for f in sorted(os.listdir(d)):
                if f.endswith(".ttf") and "Mono" not in f:
                    out.append(os.path.join(d, f))
    return out


FONTS = fonts()


def make_document(rng, w, h):
    """Render a plausible printed page."""
    paper = np.array([255, 255, 255]) - rng.integers(0, 22, 3) * np.array([0.3, 0.5, 1.0])
    img = Image.new("RGB", (w, h), tuple(int(c) for c in paper))
    d = ImageDraw.Draw(img)
    margin = int(w * rng.uniform(0.07, 0.12))
    y = margin
    ink = tuple(int(c) for c in rng.integers(10, 60, 3))
    words = LATIN + (GREEK if rng.random() < 0.5 else [])
    font_path = FONTS[rng.integers(len(FONTS))]
    # Heading
    hf = ImageFont.truetype(font_path, int(h * 0.035))
    d.text((margin, y), " ".join(rng.choice(words, 3)).title(), font=hf, fill=ink)
    y += int(h * 0.07)
    body = ImageFont.truetype(font_path, int(h * rng.uniform(0.014, 0.02)))
    lh = int(body.size * 1.5)
    while y < h - margin - lh:
        r = rng.random()
        if r < 0.08:
            # table block
            rows, cols = rng.integers(3, 6), rng.integers(2, 5)
            th = rows * lh * 1.3
            if y + th > h - margin:
                break
            cw = (w - 2 * margin) / cols
            for i in range(rows + 1):
                yy = int(y + i * lh * 1.3)
                d.line([(margin, yy), (w - margin, yy)], fill=ink, width=2)
            for j in range(cols + 1):
                xx = int(margin + j * cw)
                d.line([(xx, y), (xx, int(y + th))], fill=ink, width=2)
            for i in range(rows):
                for j in range(cols):
                    d.text((int(margin + j * cw + 8), int(y + i * lh * 1.3 + 4)), str(rng.choice(words)), font=body, fill=ink)
            y += int(th + lh)
        elif r < 0.12:
            # image block
            bh = int(h * rng.uniform(0.08, 0.16))
            if y + bh > h - margin:
                break
            col = tuple(int(c) for c in rng.integers(40, 220, 3))
            d.rectangle([margin, y, margin + int((w - 2 * margin) * rng.uniform(0.3, 1.0)), y + bh], fill=col)
            y += bh + lh
        elif r < 0.2:
            y += lh  # paragraph gap
        else:
            x = margin
            line_end = w - margin - (rng.integers(0, w // 3) if rng.random() < 0.2 else 0)
            while True:
                word = str(rng.choice(words))
                tw = d.textlength(word + " ", font=body)
                if x + tw > line_end:
                    break
                d.text((x, y), word, font=body, fill=ink)
                x += tw
            y += lh
    return np.array(img)


def arc_profile(kind, rng, n):
    """Return x(s), z(s) for s in [0,1] (page width = 1) via integrated bend angle."""
    s = np.linspace(0, 1, n)
    if kind == "flat":
        k = np.zeros(n)
    elif kind == "curl":
        # one edge curls up (paper rolled from storage)
        side = rng.choice([-1, 1])
        start = rng.uniform(0.45, 0.75)
        strength = rng.uniform(1.0, 2.6)
        t = np.clip((s - start) / (1 - start), 0, 1) if side > 0 else np.clip(((1 - s) - start) / (1 - start), 0, 1)
        k = strength * t * side
    elif kind == "wave":
        k = rng.uniform(1.0, 2.2) * np.sin(2 * math.pi * (s * rng.uniform(0.8, 1.5) + rng.uniform(0, 1)))
    elif kind == "fold":
        # paper that was folded in half and now lies open: soft crease
        c = rng.uniform(0.4, 0.6)
        k = rng.uniform(4, 9) * np.exp(-((s - c) / 0.03) ** 2) * rng.choice([-1, 1])
    elif kind == "book":
        # open book: both pages rise steeply from the spine, then flatten and
        # droop slightly toward the outer edges. Height is toward the camera.
        spine = rng.uniform(0.46, 0.54)
        A = rng.uniform(0.05, 0.13)
        wdt = rng.uniform(0.05, 0.12)
        xd = np.linspace(0, 1, 4000)
        d = np.abs(xd - spine)
        zd = A * (1 - np.exp(-d / wdt)) - A * 0.6 * (d / 0.5) ** 2
        seg = np.hypot(np.diff(xd), np.diff(zd))
        sd = np.concatenate([[0], np.cumsum(seg)])
        sd /= sd[-1]
        xs = np.interp(s, sd, xd)
        zs = np.interp(s, sd, zd)
        scale = 1.0 / seg.sum()
        return xs * scale, -zs * scale
    else:
        raise ValueError(kind)
    theta = np.concatenate([[0], np.cumsum((k[1:] + k[:-1]) / 2 * np.diff(s))])
    theta -= theta.mean()
    x = np.concatenate([[0], np.cumsum(np.cos(theta[1:]) * np.diff(s))])
    z = np.concatenate([[0], np.cumsum(np.sin(theta[1:]) * np.diff(s))])
    return x, z


def rot(yaw, pitch, roll):
    cy, sy = math.cos(yaw), math.sin(yaw)
    cp, sp = math.cos(pitch), math.sin(pitch)
    cr, sr = math.cos(roll), math.sin(roll)
    Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Rx = np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]])
    Rz = np.array([[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]])
    return Rz @ Rx @ Ry


def make_background(rng, W, H, kind):
    if kind == "dark":
        base = rng.integers(15, 70, 3)
        bg = np.ones((H, W, 3)) * base
        bg += rng.normal(0, 4, (H, W, 1))
    elif kind == "light":  # hard: light table, low contrast with paper
        base = rng.integers(170, 215, 3)
        bg = np.ones((H, W, 3)) * base
        bg += cv2.GaussianBlur(rng.normal(0, 18, (H, W, 1)).astype(np.float32), (0, 0), 25)[..., None]
    elif kind == "wood":
        base = np.array([rng.integers(60, 120), rng.integers(40, 80), rng.integers(20, 50)])[::-1]
        xs = np.linspace(0, 1, W)[None, :]
        ys = np.linspace(0, 1, H)[:, None]
        grain = np.sin((xs * 40 + np.sin(ys * 6 + xs * 3) * 2) * math.pi) * 0.5 + 0.5
        noise = cv2.GaussianBlur(rng.normal(0, 1, (H, W)).astype(np.float32), (0, 0), 3)
        bg = base[None, None, :] * (0.75 + 0.35 * grain[..., None] + 0.08 * noise[..., None])
    elif kind == "pattern":
        base = rng.integers(40, 200, 3)
        alt = rng.integers(40, 200, 3)
        period = rng.integers(20, 80)
        xs, ys = np.meshgrid(np.arange(W), np.arange(H))
        m = ((xs // period + ys // period) % 2)[..., None]
        bg = np.where(m, base, alt).astype(np.float64)
    else:  # clutter
        bg = np.ones((H, W, 3)) * rng.integers(50, 160, 3)
        for _ in range(rng.integers(4, 12)):
            c = rng.integers(0, 255, 3)
            x0, y0 = rng.integers(0, W), rng.integers(0, H)
            pts = np.array([[x0, y0], [x0 + rng.integers(-400, 400), y0 + rng.integers(-50, 50)],
                            [x0 + rng.integers(-400, 400), y0 + rng.integers(100, 500)]], np.int32)
            cv2.fillConvexPoly(bg, pts, c.tolist())
        bg = cv2.GaussianBlur(bg.astype(np.float32), (0, 0), 1.0)
    return np.clip(bg, 0, 255).astype(np.float32)


def render_scene(rng, idx, out, W=1440, H=1920, hard=False):
    kind = rng.choice(["flat", "flat", "curl", "wave", "fold", "book", "book"])
    bg_kind = rng.choice(["dark", "wood", "light", "pattern", "clutter"])
    aspect = rng.choice([1.4142, 1.2941, 1.5, 1.0]) if kind != "book" else rng.choice([0.75, 0.7])
    doc_w = 1000
    doc_h = int(doc_w * aspect)
    if kind == "book":
        # spread = two pages side by side
        left = make_document(rng, doc_w // 2, doc_h)
        right = make_document(rng, doc_w // 2, doc_h)
        doc = np.concatenate([left, right], axis=1)
    else:
        doc = make_document(rng, doc_w, doc_h)

    # --- 3D surface: page width 1 (arc length), height = aspect
    nx, ny = 81, 81
    x_s, z_s = arc_profile(kind, rng, nx)
    page_h = doc_h / doc_w
    us = np.linspace(0, 1, nx)
    vs = np.linspace(0, 1, ny)
    X = np.tile(x_s[None, :], (ny, 1)) - x_s[-1] / 2
    Z = np.tile(z_s[None, :], (ny, 1))
    Y = np.tile((vs * page_h - page_h / 2)[:, None], (1, nx))
    # small twist/lift along y for realism
    Z = Z + rng.uniform(-0.03, 0.03) * (Y / page_h) * (X / 0.5)
    P = np.stack([X, Y, Z], -1)

    # --- camera
    fov = math.radians(rng.uniform(60, 72))  # FOV across the long side, like a phone main camera
    f = (max(W, H) / 2) / math.tan(fov / 2)
    severity = rng.choice([1.0, 1.3, 1.6]) if hard else rng.choice([0.4, 0.8, 1.0, 1.3])
    R = rot(rng.normal(0, 0.18) * severity, rng.normal(0, 0.28) * severity, rng.uniform(-0.25, 0.25) * severity)
    Pc = P @ R.T
    # place at distance so page fills 45-85% of frame
    extent = max(1.0, page_h)
    fill = rng.uniform(0.55, 0.95)
    dist = f * extent / (fill * min(W, H) * 1.05)
    Pc[..., 2] += dist  # camera looks down +z; page faces camera (z negative of surface flips to closer)
    Pc[..., 2] -= Pc[..., 2].mean() - dist
    # move the page within the frame by translating it in 3D (the principal
    # point of a phone camera stays at the image centre)
    shift = rng.uniform(-0.08, 0.08, 2) * np.array([W, H])
    Pc[..., 0] += shift[0] * dist / f
    Pc[..., 1] += shift[1] * dist / f
    px = f * Pc[..., 0] / Pc[..., 2] + W / 2
    py = f * Pc[..., 1] / Pc[..., 2] + H / 2
    if px.min() < 6 or py.min() < 6 or px.max() > W - 6 or py.max() > H - 6:
        return None  # page leaves the frame; caller retries

    # --- normals for shading
    dX = np.gradient(Pc, axis=1)
    dY = np.gradient(Pc, axis=0)
    N = np.cross(dX, dY)
    N /= np.linalg.norm(N, axis=-1, keepdims=True)
    light = np.array([rng.uniform(-0.6, 0.6), rng.uniform(-0.6, 0.6), -1.0])
    light /= np.linalg.norm(light)
    shade = np.clip(np.abs((N * light).sum(-1)), 0, 1) * rng.uniform(0.35, 0.6) + rng.uniform(0.45, 0.7)

    # --- inverse map via triangle rasterization
    mapx = np.full((H, W), -1, np.float32)
    mapy = np.full((H, W), -1, np.float32)
    shademap = np.zeros((H, W), np.float32)
    du = (doc.shape[1] - 1)
    dv = (doc.shape[0] - 1)
    for j in range(ny - 1):
        for i in range(nx - 1):
            for tri in (((j, i), (j, i + 1), (j + 1, i)), ((j + 1, i + 1), (j + 1, i), (j, i + 1))):
                src = np.float32([[us[b] * du, vs[a] * dv] for a, b in tri])
                dst = np.float32([[px[a, b], py[a, b]] for a, b in tri])
                x0, y0 = np.floor(dst.min(0)).astype(int)
                x1, y1 = np.ceil(dst.max(0)).astype(int) + 1
                x0, y0 = max(x0, 0), max(y0, 0)
                x1, y1 = min(x1, W), min(y1, H)
                if x1 <= x0 or y1 <= y0:
                    continue
                A = cv2.getAffineTransform(dst - np.float32([x0, y0]), src)
                gx, gy = np.meshgrid(np.arange(x1 - x0, dtype=np.float32), np.arange(y1 - y0, dtype=np.float32))
                sx = A[0, 0] * gx + A[0, 1] * gy + A[0, 2]
                sy = A[1, 0] * gx + A[1, 1] * gy + A[1, 2]
                # barycentric inside test
                T = np.array([[dst[1, 0] - dst[0, 0], dst[2, 0] - dst[0, 0]], [dst[1, 1] - dst[0, 1], dst[2, 1] - dst[0, 1]]])
                det = np.linalg.det(T)
                if abs(det) < 1e-9:
                    continue
                Ti = np.linalg.inv(T)
                qx = gx + x0 - dst[0, 0]
                qy = gy + y0 - dst[0, 1]
                l1 = Ti[0, 0] * qx + Ti[0, 1] * qy
                l2 = Ti[1, 0] * qx + Ti[1, 1] * qy
                inside = (l1 >= -1e-3) & (l2 >= -1e-3) & (l1 + l2 <= 1 + 1e-3)
                # z-buffer approximation: later triangles (closer for typical poses) win
                sub_x = mapx[y0:y1, x0:x1]
                sub_y = mapy[y0:y1, x0:x1]
                sub_s = shademap[y0:y1, x0:x1]
                sub_x[inside] = sx[inside]
                sub_y[inside] = sy[inside]
                sh = np.array([shade[a, b] for a, b in tri])
                sub_s[inside] = (sh[0] * (1 - l1 - l2) + sh[1] * l1 + sh[2] * l2)[inside]

    page_mask = (mapx >= 0).astype(np.float32)
    warped = cv2.remap(doc.astype(np.float32), mapx, mapy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    bg = make_background(rng, W, H, bg_kind)
    # soft anti-aliased page edge
    soft = cv2.GaussianBlur(page_mask, (0, 0), 0.8)[..., None]
    # contact shadow around the page
    shadow = cv2.GaussianBlur(page_mask, (0, 0), rng.uniform(4, 18))[..., None]
    bg = bg * (1 - 0.35 * shadow * (1 - soft))
    img = warped * shademap[..., None] * soft + bg * (1 - soft)

    # cast shadow (hand/phone) across part of the scene
    if rng.random() < 0.5:
        sm = np.zeros((H, W), np.float32)
        cx, cy = rng.integers(0, W), rng.integers(0, H)
        pts = np.array([[cx, cy], [cx + rng.integers(300, 900), cy + rng.integers(-200, 200)],
                        [cx + rng.integers(100, 700), cy + rng.integers(400, 1100)]], np.int32)
        cv2.fillConvexPoly(sm, pts, 1.0)
        sm = cv2.GaussianBlur(sm, (0, 0), rng.uniform(20, 60))
        img *= (1 - rng.uniform(0.2, 0.45) * sm)[..., None]

    # light falloff / vignette + colour cast
    yy, xx = np.mgrid[0:H, 0:W]
    lx, ly = rng.uniform(0, W), rng.uniform(0, H)
    fall = 1 - rng.uniform(0.05, 0.3) * (((xx - lx) ** 2 + (yy - ly) ** 2) / (W * W + H * H))
    img *= fall[..., None]
    img *= np.array([rng.uniform(0.9, 1.05), 1.0, rng.uniform(0.85, 1.1)])[None, None, :]  # BGR-ish cast
    # sensor noise + slight defocus
    if hard:
        img *= rng.uniform(0.35, 1.0)  # low light
    img = cv2.GaussianBlur(img, (0, 0), rng.uniform(0.3, 2.2 if hard else 1.2))
    img += rng.normal(0, rng.uniform(1.5, 9 if hard else 5), img.shape)
    img = np.clip(img, 0, 255).astype(np.uint8)

    # JPEG round-trip
    ok, enc = cv2.imencode(".jpg", img[..., ::-1], [cv2.IMWRITE_JPEG_QUALITY, int(rng.integers(70, 92))])
    img = cv2.imdecode(enc, cv2.IMREAD_COLOR)[..., ::-1]

    name = f"s{idx:03d}"
    Image.fromarray(img).save(os.path.join(out, name + ".jpg"), quality=92)
    Image.fromarray(img).save(os.path.join(out, name + ".ppm"))
    os.makedirs(os.path.join(out, "docs"), exist_ok=True)
    Image.fromarray(doc).save(os.path.join(out, "docs", name + ".png"))

    # ground truth grid: doc (u,v) -> image px, sampled 21x21 by bilinear on the mesh
    g = 21
    gu = np.linspace(0, 1, g)
    grid = []
    for v in gu:
        row = []
        for u in gu:
            fi, fj = u * (nx - 1), v * (ny - 1)
            i0, j0 = min(int(fi), nx - 2), min(int(fj), ny - 2)
            a, b = fi - i0, fj - j0
            def at(arr):
                return (arr[j0, i0] * (1 - a) * (1 - b) + arr[j0, i0 + 1] * a * (1 - b)
                        + arr[j0 + 1, i0] * (1 - a) * b + arr[j0 + 1, i0 + 1] * a * b)
            row.append([float(at(px)), float(at(py))])
        grid.append(row)
    corners = [grid[0][0], grid[0][-1], grid[-1][-1], grid[-1][0]]
    meta = {
        "name": name, "kind": str(kind), "background": str(bg_kind), "width": W, "height": H,
        "fov_deg": math.degrees(fov), "focal_px": f, "doc_aspect": doc_h / doc_w,
        "corners": corners, "grid": grid,
    }
    with open(os.path.join(out, name + ".json"), "w") as fh:
        json.dump(meta, fh)
    return meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="bench_out")
    ap.add_argument("--count", type=int, default=40)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--hard", action="store_true")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    rng = np.random.default_rng(a.seed)
    idx = 0
    tries = 0
    while idx < a.count and tries < a.count * 10:
        tries += 1
        m = render_scene(rng, idx, a.out, hard=a.hard)
        if m:
            print(m["name"], m["kind"], m["background"], flush=True)
            idx += 1


if __name__ == "__main__":
    main()
