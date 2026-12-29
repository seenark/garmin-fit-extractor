// Pure route selector for the separate layout: which drawable runs of a range get a map cell. No React, no I/O.
import type { MapFrame } from "../share-card/map-context";
import type { ShareSize } from "../share-card/options";

/** Maps in the separate layout's grid (4 columns), per image size. */
export const SEPARATE_CELLS: Readonly<Record<ShareSize, number>> = { story: 24, portrait: 20, square: 16 };
/** A route repeats an already picked one when its map frame overlaps at least this much (intersection over union)... */
export const REPEAT_OVERLAP = 0.8;
/** ...and its distance is within this share of the picked route's. */
export const REPEAT_DISTANCE = 0.1;
/** The effective Run Type name that ranks a run ahead of every other. */
export const RACE_RUN_TYPE = "Race";

/** `frame` is null for a run without a map frame; such a run repeats no other. */
export interface PickableRoute { localDate: string; distanceMeters: number; runTypeName: string | null; frame: MapFrame | null }

function overlap(a: MapFrame, b: MapFrame): number {
  const w = Math.min(a.east, b.east) - Math.max(a.west, b.west);
  const h = Math.min(a.north, b.north) - Math.max(a.south, b.south);
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h;
  const area = (f: MapFrame) => (f.east - f.west) * (f.north - f.south);
  return inter / (area(a) + area(b) - inter);
}

const repeats = (a: PickableRoute, b: PickableRoute) =>
  a.frame !== null && b.frame !== null && overlap(a.frame, b.frame) >= REPEAT_OVERLAP
  && Math.abs(a.distanceMeters - b.distanceMeters) <= REPEAT_DISTANCE * Math.max(a.distanceMeters, b.distanceMeters);

/** Races first, then the rest; each longest first, earlier date on a tie. Skips repeats of a picked route. Returns at most `cells`, oldest first. */
export function pickRoutes<T extends PickableRoute>(routes: readonly T[], cells: number): T[] {
  const rank = (r: T) => (r.runTypeName === RACE_RUN_TYPE ? 0 : 1);
  const ordered = [...routes].sort((a, b) => rank(a) - rank(b) || b.distanceMeters - a.distanceMeters || (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0));
  const picked: T[] = [];
  for (const route of ordered) {
    if (picked.length >= cells) break;
    if (!picked.some((p) => repeats(route, p))) picked.push(route);
  }
  return picked.sort((a, b) => (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0));
}
