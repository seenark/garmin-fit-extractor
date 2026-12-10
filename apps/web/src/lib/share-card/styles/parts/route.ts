import { routeHead, routeStroke } from "../../video";
import { mapElements, plateElement, type MapLayer, type RouteTransform } from "./map";

export interface RouteBox { x: number; y: number; width: number; height: number }
export interface RouteColors { line: string; start: string; end: string; /** Optional outline drawn around both dots. */ rim?: string }
export type RoutePoints = readonly (readonly [number, number])[];

const round = (value: number) => Math.round(value * 10) / 10;

/** The uniform scale and offset that fit the points' bounding box into `box` (inset on every side), centred. A route with no extent has scale 0 and collapses to the box centre. */
export function routeTransform(points: RoutePoints, box: RouteBox, inset = 0): RouteTransform {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const spanX = maxX - minX, spanY = maxY - minY;
  const innerWidth = Math.max(0, box.width - 2 * inset), innerHeight = Math.max(0, box.height - 2 * inset);
  const scale = Math.max(spanX, spanY) > 0 ? Math.min(spanX > 0 ? innerWidth / spanX : Infinity, spanY > 0 ? innerHeight / spanY : Infinity) : 0;
  return { scale, offsetX: box.x + box.width / 2 - ((minX + maxX) / 2) * scale, offsetY: box.y + box.height / 2 - ((minY + maxY) / 2) * scale };
}

/** Fits the points' bounding box into `box`, uniformly scaled and centred, so the route keeps its shape. A route with no extent collapses to the box centre. */
export function fitRoute(points: RoutePoints, box: RouteBox, inset = 0): [number, number][] {
  const { scale, offsetX, offsetY } = routeTransform(points, box, inset);
  return points.map(([x, y]) => [x * scale + offsetX, y * scale + offsetY]);
}

/** Catmull-Rom spline through the points, written as cubic Béziers. */
function smoothPath(points: readonly [number, number][]): string {
  const at = (index: number) => points[Math.min(points.length - 1, Math.max(0, index))]!;
  let path = `M${round(points[0]![0])} ${round(points[0]![1])}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const [p0, p1, p2, p3] = [at(index - 1), at(index), at(index + 1), at(index + 2)];
    path += `C${round(p1[0] + (p2[0] - p0[0]) / 6)} ${round(p1[1] + (p2[1] - p0[1]) / 6)} ${round(p2[0] - (p3[0] - p1[0]) / 6)} ${round(p2[1] - (p3[1] - p1[1]) / 6)} ${round(p2[0])} ${round(p2[1])}`;
  }
  return path;
}

/** SVG for a Route Shape: a smooth line with a start and an end dot. No map, no coordinates. `drawn` below 1 shows only that fraction of the line, dimmed, with a bright tail and a head marker (`head` off for casings and ghosts), without the end dot. */
export function routeElements(points: RoutePoints, box: RouteBox, colors: RouteColors, strokeWidth = 12, drawn = 1, head = true): string {
  if (points.length === 0) return "";
  const fitted = fitRoute(points, box, strokeWidth * 2);
  const first = fitted[0]!, last = fitted[fitted.length - 1]!;
  const dot = ([x, y]: [number, number], fill: string) => `<circle cx="${round(x)}" cy="${round(y)}" r="${round(strokeWidth * 1.1)}" fill="${fill}"${colors.rim ? ` stroke="${colors.rim}" stroke-width="${round(strokeWidth * .4)}"` : ""}/>`;
  const line = fitted.length > 1
    ? routeStroke(smoothPath(fitted), `fill="none" stroke="${colors.line}" stroke-width="${round(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"`, drawn)
    : "";
  const marker = head ? routeHead(fitted, drawn, strokeWidth, colors.end === "none" ? colors.line : colors.end, colors.rim) : "";
  return `<g data-share-route="">${line}${dot(first, colors.start)}${drawn < 1 ? marker : dot(last, colors.end)}</g>`;
}

/** Share of the frame's short side left as map around a route drawn over Map Context. */
export const MAP_ROUTE_PADDING = .12;

/** The box a route is fitted in when drawn over `map`: `box` itself without a map, else `box` inset on every side so some map shows around the run. */
export function mapRouteBox(box: RouteBox, map: MapLayer | undefined): RouteBox {
  if (!map?.image) return box;
  const pad = MAP_ROUTE_PADDING * Math.min(box.width, box.height);
  return { x: box.x + pad, y: box.y + pad, width: box.width - 2 * pad, height: box.height - 2 * pad };
}

/**
 * Map Context for a route drawn by `routeElements` with the same `box` and `strokeWidth`: the roads and buildings under its line, placed by the same
 * fit so the line sits on its roads. Draw it before the route, in a layer without shadow filters. Empty without a map layer or a route extent.
 */
export function routeMap(points: RoutePoints, box: RouteBox, strokeWidth: number, map: MapLayer | undefined, inset = strokeWidth * 2): string {
  if (!map || points.length === 0) return "";
  const plate = map.plate ? plateElement(map.plate, box) : "";
  if (!map.image) return plate;
  const transform = routeTransform(points, mapRouteBox(box, map), inset);
  return transform.scale > 0 ? plate + mapElements({ ...map, image: map.image }, box, transform) : plate;
}
