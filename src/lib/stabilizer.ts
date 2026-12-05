import type { LiveDocumentEvent, NormPoint } from 'nexscan-native';

type Quad = [NormPoint, NormPoint, NormPoint, NormPoint];

/**
 * Turns raw 5 Hz detections into a calm outline.
 *
 *  - Dead band: sub-pixel changes are ignored, so a still page stays still.
 *  - Small moves are eased (half-way per update), hiding sensor noise.
 *  - A big jump must be seen twice in a row before the outline follows, so a
 *    single odd frame can't throw it across the screen.
 *  - A page must be seen twice to appear and missed three times (~0.6 s)
 *    to disappear.
 */
export class OutlineStabilizer {
  private shown: Quad | null = null;
  private pending: Quad | null = null;
  private seen = 0;
  private misses = 0;

  static DEAD_BAND = 0.006;
  static SMALL_MOVE = 0.05;
  static CONFIRM = 0.035;

  reset() {
    this.shown = this.pending = null;
    this.seen = this.misses = 0;
  }

  /** Returns the event to display (corners replaced), or null to hide. */
  update(ev: LiveDocumentEvent): LiveDocumentEvent | null {
    if (!ev.found) {
      this.misses++;
      this.pending = null;
      this.seen = 0;
      if (this.misses >= 3) this.shown = null;
      return this.shown ? { ...ev, found: true, corners: this.shown } : null;
    }
    this.misses = 0;
    const next = ev.corners as Quad;

    if (!this.shown) {
      if (this.pending && dist(this.pending, next) < OutlineStabilizer.CONFIRM) this.seen++;
      else this.seen = 1;
      this.pending = next;
      if (this.seen >= 2) {
        this.shown = next;
        this.pending = null;
      }
      return this.shown ? { ...ev, corners: this.shown } : null;
    }

    const d = dist(this.shown, next);
    if (d < OutlineStabilizer.DEAD_BAND) {
      this.pending = null;
    } else if (d < OutlineStabilizer.SMALL_MOVE) {
      this.pending = null;
      this.shown = lerp(this.shown, next, 0.5);
    } else if (this.pending && dist(this.pending, next) < OutlineStabilizer.CONFIRM) {
      this.shown = next;
      this.pending = null;
    } else {
      this.pending = next;
    }
    return { ...ev, corners: this.shown };
  }
}

function dist(a: Quad, b: Quad) {
  let m = 0;
  for (let i = 0; i < 4; i++) m = Math.max(m, Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1]));
  return m;
}

function lerp(a: Quad, b: Quad, t: number): Quad {
  return a.map((p, i) => [p[0] + (b[i][0] - p[0]) * t, p[1] + (b[i][1] - p[1]) * t]) as Quad;
}
