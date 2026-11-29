import type { Boundary, NormPoint } from 'nexscan-native';

export type Rect = { x: number; y: number; width: number; height: number };

/** Where a w×h frame lands inside a view with aspect-fill (cover). */
export function coverRect(frameW: number, frameH: number, viewW: number, viewH: number): Rect {
  const s = Math.max(viewW / frameW, viewH / frameH);
  const width = frameW * s;
  const height = frameH * s;
  return { x: (viewW - width) / 2, y: (viewH - height) / 2, width, height };
}

/** Where a w×h image lands inside a box with aspect-fit (contain). */
export function containRect(imgW: number, imgH: number, boxW: number, boxH: number, boxX = 0, boxY = 0): Rect {
  const s = Math.min(boxW / imgW, boxH / imgH);
  const width = imgW * s;
  const height = imgH * s;
  return { x: boxX + (boxW - width) / 2, y: boxY + (boxH - height) / 2, width, height };
}

/** Rotate the page a quarter turn clockwise by relabelling its sides. */
export function rotateBoundaryCW(b: Boundary): Boundary {
  const [tl, tr, br, bl] = b.corners;
  return {
    ...b,
    corners: [bl, tl, tr, br],
    top: [...b.left].reverse(),
    right: b.top,
    bottom: [...b.right].reverse(),
    left: b.bottom,
  };
}

/** Straight-edged boundary through four corners. */
export function boundaryFromCorners(c: NormPoint[], base?: Boundary): Boundary {
  const [tl, tr, br, bl] = c as [NormPoint, NormPoint, NormPoint, NormPoint];
  return {
    found: true,
    confidence: base?.confidence ?? 1,
    curved: false,
    corners: [tl, tr, br, bl],
    top: [tl, tr],
    right: [tr, br],
    bottom: [bl, br],
    left: [tl, bl],
  };
}

/** Outline path through the boundary polylines, in view coordinates. */
export function boundaryPath(b: Boundary, r: Rect): string {
  const px = (p: NormPoint) => `${(r.x + p[0] * r.width).toFixed(1)},${(r.y + p[1] * r.height).toFixed(1)}`;
  const ring = [...b.top, ...b.right.slice(1), ...[...b.bottom].reverse().slice(1), ...[...b.left].reverse().slice(1)];
  return `M${ring.map(px).join('L')}Z`;
}

/** Is the quad convex and not degenerate? (corner editor validation) */
export function isValidQuad(c: NormPoint[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = c[i];
    const b = c[(i + 1) % 4];
    const d = c[(i + 2) % 4];
    const cross = (b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0]);
    if (Math.abs(cross) < 1e-4) return false;
    const s = Math.sign(cross);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}
