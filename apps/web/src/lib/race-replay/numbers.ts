// Small numeric helpers shared by the replay's pure parts.
import type { Rig } from "./scenes/scene";

export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const smooth = (k: number) => k * k * (3 - 2 * k);
/** The same direction as an angle between -180 and 180 degrees, in radians. */
export const halfTurn = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
/** Height and distance mix geometrically, so the move from 4 m to 150 m feels even. */
export const mixRig = (a: Rig, b: Rig, k: number): Rig =>
  ({ height: a.height * (b.height / a.height) ** k, back: a.back * (b.back / a.back) ** k, y: mix(a.y, b.y, k), turn: mix(a.turn, b.turn, k) });

/** The value at `x` between [x, value] stops. */
export function ramp<T>(stops: readonly (readonly [number, T])[], x: number, between: (from: T, to: T, k: number) => T): T {
  const next = stops.findIndex(([edge]) => edge > x);
  if (next === 0) return stops[0]![1];
  if (next < 0) return stops.at(-1)![1];
  const [a, from] = stops[next - 1]!, [b, to] = stops[next]!;
  return between(from, to, (x - a) / (b - a));
}

/** Where a value lies in a rising column: the sample before it, and the share of the way to the next. */
export type Place = readonly [index: number, share: number];
export function locate(values: ArrayLike<number>, value: number): Place {
  let low = 0, high = values.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (values[middle]! <= value) low = middle; else high = middle;
  }
  return [low, Math.min(1, Math.max(0, (value - values[low]!) / (values[high]! - values[low]! || 1)))];
}
export const at = (values: ArrayLike<number>, [i, share]: Place) => values[i]! + (values[i + 1]! - values[i]!) * share;

export function gaussian(values: readonly number[], sigma: number): number[] {
  const radius = Math.ceil(sigma * 3), last = values.length - 1;
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, k) => Math.exp(-((k - radius) ** 2) / (2 * sigma * sigma)));
  const weight = kernel.reduce((sum, value) => sum + value, 0);
  return values.map((_, i) => {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += values[Math.min(last, Math.max(0, i + k))]! * kernel[k + radius]!;
    return sum / weight;
  });
}
