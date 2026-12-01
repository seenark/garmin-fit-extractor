/** Movement (px) before a press counts as a drag at all. */
export const DRAG_SLOP = 8;
/** A swipe needs at least this much sideways travel. */
export const SWIPE_MIN = 48;
/** ...or this share of the card's width, whichever is larger. */
export const SWIPE_SHARE = 0.2;

/** Which way a drag is going once it passed the slop: sideways swipes the day, vertical is left to page scroll. */
export function dragAxis(dx: number, dy: number): "x" | "y" | null {
  if (Math.abs(dx) <= DRAG_SLOP && Math.abs(dy) <= DRAG_SLOP) return null;
  return Math.abs(dx) > Math.abs(dy) * 1.2 ? "x" : "y";
}

/** Day to move after a sideways drag: +1 next day (finger moved left), -1 previous day, 0 spring back. */
export function swipeStep(dx: number, width: number): -1 | 0 | 1 {
  if (Math.abs(dx) < Math.max(SWIPE_MIN, width * SWIPE_SHARE)) return 0;
  return dx < 0 ? 1 : -1;
}
