// Pure camera maths over Web Mercator for anything drawn on the real map. No DOM, no I/O.
import type { MapFrame } from "../share-card/map-context";
import type { Province, ProvinceMap } from "../year-wrap/provinces-map";

/** Web Mercator, the world as 0..1 on both axes, y down. */
export type Point = readonly [number, number];
/** Centre of the frame, the world's width in frame pixels, and the tilt in degrees. */
export interface Camera { x: number; y: number; scale: number; pitch: number }
export type View = Omit<Camera, "pitch">;
export interface Size { width: number; height: number }
export interface Bounds { left: number; top: number; right: number; bottom: number }

/** Zoom 17 of the map, which is laid out at twice the frame: a tiny route is not blown up past it. */
export const MAX_SCALE = 256 * 2 ** 17;
export const PITCH = 55;
/** Camera distance in frame pixels: that of a 1920-high frame at MapLibre's default field of view. The same at every size, so a shorter frame is a crop of the tall one, not another perspective. */
export const FOCAL = 1920 / 2 / Math.tan(36.87 / 2 * Math.PI / 180);

export const mercatorX = (lon: number) => (lon + 180) / 360;
export const mercatorY = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2;

export function bounds(points: Iterable<readonly [number, number]>): Bounds {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [x, y] of points) {
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return { left, top, right, bottom };
}

/** Longitude and latitude of a Route Shape point (unit square) in its map frame. */
export const lonLat = ([x, y]: readonly [number, number], { west, east, north, south }: MapFrame) =>
  [west + x * (east - west), north - y * (north - south)] as const;

/** Points of a Route Shape (unit square) placed in its map frame. */
export function placeRoute(points: readonly (readonly [number, number])[], frame: MapFrame): Point[] {
  return points.map((point): Point => {
    const [lon, lat] = lonLat(point, frame);
    return [mercatorX(lon), mercatorY(lat)];
  });
}

/** 0..1 share of the line at each point; safe when all points are equal. */
export function sharesOf(points: readonly Point[]): number[] {
  let length = 0;
  const lengths = points.map(([x, y], i) => (length += i ? Math.hypot(x - points[i - 1]![0], y - points[i - 1]![1]) : 0));
  return lengths.map((at, i) => (length ? at / length : i ? 1 : 0));
}

/** Frame position of a point under an untilted camera. */
export function project(camera: Camera, [x, y]: Point, size: Size): readonly [number, number] {
  return [(x - camera.x) * camera.scale + size.width / 2, (y - camera.y) * camera.scale + size.height / 2];
}

/** Frame position of a point on the ground under a tilted camera, as MapLibre shows it. */
export function perspective(camera: Camera, [px, py]: Point, size: Size): readonly [number, number] {
  const x = (px - camera.x) * camera.scale, y = (py - camera.y) * camera.scale;
  const tilt = camera.pitch * Math.PI / 180;
  // Never at or behind the eye.
  const near = FOCAL / Math.max(FOCAL / 10, FOCAL - y * Math.sin(tilt));
  return [size.width / 2 + x * near, size.height / 2 + y * Math.cos(tilt) * near];
}

/** The untilted view that centres the points in `box`, as large as they fit, capped at map zoom 17. */
export function fit(points: readonly Point[], box: Bounds, size: Size): View {
  const { left, top, right, bottom } = bounds(points);
  // A zero span gives Infinity, which the cap replaces.
  const scale = Math.min((box.right - box.left) / (right - left), (box.bottom - box.top) / (bottom - top), MAX_SCALE);
  return { scale, x: (left + right) / 2 - ((box.left + box.right) / 2 - size.width / 2) / scale, y: (top + bottom) / 2 - ((box.top + box.bottom) / 2 - size.height / 2) / scale };
}

/** `flat`, unless tilting pushes the points out of `box`: the near part grows. Then recentred and widened until they fit. */
export function tiltedView(points: readonly Point[], flat: View, box: Bounds, size: Size): View {
  const camera: Camera = { ...flat, pitch: PITCH };
  const seen = () => bounds(points.map((point) => perspective(camera, point, size)));
  const inside = (b: Bounds) => b.left >= box.left && b.right <= box.right && b.top >= box.top && b.bottom <= box.bottom;
  for (let step = 0; step < 40; step++) {
    let now = seen();
    if (inside(now)) break;
    camera.x += ((now.left + now.right) / 2 - (box.left + box.right) / 2) / camera.scale;
    camera.y += ((now.top + now.bottom) / 2 - (box.top + box.bottom) / 2) / (camera.scale * Math.cos(PITCH * Math.PI / 180));
    now = seen();
    if (inside(now)) break;
    const shrink = Math.min((box.right - box.left) / (now.right - now.left), (box.bottom - box.top) / (now.bottom - now.top));
    if (shrink < 1) camera.scale *= shrink * 0.98;
  }
  return { x: camera.x, y: camera.y, scale: camera.scale };
}

/** Zooms from one view to another about the one ground point that stays still. */
export function between(a: View, b: View, t: number): View {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const scale = a.scale * (b.scale / a.scale) ** t;
  const k = Math.abs(a.scale - b.scale) <= 1e-9 * a.scale ? 1 - t : (1 / scale - 1 / b.scale) / (1 / a.scale - 1 / b.scale);
  return { scale, x: b.x + (a.x - b.x) * k, y: b.y + (a.y - b.y) * k };
}

export const smooth = (value: number) => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

const corners = ({ west, east, north, south }: Province["polygons"][number]): Point[] => [[mercatorX(west), mercatorY(north)], [mercatorX(east), mercatorY(south)]];

/** North-west and south-east corners of a province's largest polygon. */
export function provinceCorners({ polygons }: Province): Point[] {
  return corners(polygons.reduce((best, p) => ((p.east - p.west) * (p.north - p.south) > (best.east - best.west) * (best.north - best.south) ? p : best)));
}

/** The corners of every polygon: fitting them shows the whole country. */
export const countryCorners = ({ provinces }: ProvinceMap): Point[] => provinces.flatMap((province) => province.polygons.flatMap(corners));
