import type { Rect } from './geometry';

/**
 * Where the page editor should grow from (and shrink back to): the on-screen
 * rect of the thumbnail that was tapped, and the radius it had.
 */
let origin: { rect: Rect; radius: number } | null = null;

export function setEditorOrigin(rect: Rect | null, radius = 36) {
  origin = rect ? { rect, radius } : null;
}

export function getEditorOrigin() {
  return origin;
}
