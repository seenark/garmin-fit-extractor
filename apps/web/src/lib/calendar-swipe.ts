import { project } from "./motion";

/** Movement (px) before a press can become a drag at all. */
export const DRAG_SLOP = 10;
/** Coast rate of a released flick: a week strip should carry a flick further than a sheet does. */
export const FLICK_DECEL = 0.99;

/** Which way a drag is going once it passed the slop: sideways pages the strip, vertical is left to page scroll. */
export function dragAxis(dx: number, dy: number): "x" | "y" | null {
  if (Math.abs(dx) < DRAG_SLOP && Math.abs(dy) < DRAG_SLOP) return null;
  return Math.abs(dx) > Math.abs(dy) ? "x" : "y";
}

/**
 * The page a sideways drag settles on: +1 the next one (finger moved left), -1 the previous one, 0 back where it was.
 * `dx` is the travel so far, `velocity` the finger's px/s at release; the flick is projected before rounding to a whole page.
 */
export function pageTarget(dx: number, velocity: number, width: number): -1 | 0 | 1 {
  if (width <= 0) return 0;
  const pages = Math.round(-(dx + project(velocity, FLICK_DECEL)) / width);
  return pages > 0 ? 1 : pages < 0 ? -1 : 0;
}
