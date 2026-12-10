export type IconPoint = readonly [number, number];

/** The icon tile is 60 x 60; the route sits in the middle `ROUTE_BOX` so the tile corners keep their pattern. */
export const TILE = 60;
export const ROUTE_BOX = 38;

/**
 * Fits a unit-square outline into the middle of the tile: the longer side spans `ROUTE_BOX`, the aspect ratio is kept
 * and the box is centred, so a thin route stays thin and every route leaves an equal margin around the tile.
 */
export function fitRoute(route: readonly IconPoint[]): { d: string; start: IconPoint } {
  const xs = route.map(p => p[0]), ys = route.map(p => p[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const k = ROUTE_BOX / (Math.max(maxX - minX, maxY - minY) || 1);
  const [ox, oy] = [TILE / 2 - ((minX + maxX) / 2) * k, TILE / 2 - ((minY + maxY) / 2) * k];
  const at = (p: IconPoint): IconPoint => [p[0] * k + ox, p[1] * k + oy];
  return { d: route.map((p, i) => `${i ? "L" : "M"}${at(p)[0].toFixed(1)} ${at(p)[1].toFixed(1)}`).join(""), start: at(route[0]!) };
}
