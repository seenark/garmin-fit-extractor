// Flyover: one run seen on the real map. Where the run is, where the words sit, and the camera at each moment. No DOM, no I/O.
import { between, countryCorners, fit, lonLat, MAX_SCALE, PITCH, placeRoute, provinceCorners, sharesOf, smooth, tiltedView, type Bounds, type Camera, type Point, type View } from "../real-map/camera";
import type { MapScript } from "../real-map/playback";
import { provinceAt, type Province, type ProvinceMap } from "../year-wrap/provinces-map";
import type { MapFrame, MapFrameResponse } from "./map-context";
import type { ShareCardModel, ShareInput } from "./model";
import { optionsInForce, SHARE_SIZES, type ShareOptions, type ShareSize } from "./options";
import { COLOR_THEMES } from "./themes";
import { SHARE_VIDEO } from "./video-file";

/** Where the run was on the real map. */
export interface RunPlace { frame: MapFrame; tilesUrl: string; province: Province; provinces: ProvinceMap }

/** Null when there is no map frame or no route, or the route did not start in a Thai province. */
export function findPlace(response: MapFrameResponse, routeShape: ShareInput["routeShape"], provinces: ProvinceMap): RunPlace | null {
  const start = routeShape?.points[0];
  if (response.status !== "available" || !start) return null;
  const { frame, tilesUrl } = response;
  const province = provinceAt(provinces, ...lonLat(start, frame));
  return province && { frame, tilesUrl, province, provinces };
}

export const FLYOVER_MARGIN = 72;
export const TITLE_SIZE = 76;
const TITLE_LEADING = 1.2;

/** Baselines of the words from the bottom up, and the box the route has above them. */
export function flyoverLayout(size: ShareSize, titleLines: number, titleSize: number, row: boolean) {
  const { width, height } = SHARE_SIZES[size];
  // The Brand Mark and the map credit.
  const foot = height - (size === "story" ? 74 : 44);
  const value = foot - 64, label = value - 56, rule = label - 44;
  const main = row ? rule - 40 : foot - 80;
  const meta = main - 118;
  const title = meta - 66 - (titleLines - 1) * titleSize * TITLE_LEADING;
  const titles = Array.from({ length: titleLines }, (_, i) => title + i * titleSize * TITLE_LEADING);
  // Room above the first baseline for Thai vowels and tone marks.
  const wordsTop = title - titleSize * 1.15;
  const area: Bounds = { left: 96, top: size === "story" ? 230 : 80, right: width - 96, bottom: wordsTop - 40 };
  return { width, height, foot, value, label, rule, main, meta, titles, wordsTop, area };
}

export interface FlyoverSetup { size: ShareSize; opening: ShareOptions["flyoverOpening"]; detail: ShareOptions["flyoverDetail"]; /** A row of secondary numbers was chosen. */ row: boolean }

export const flyoverSetup = ({ size, flyover: { opening, detail, row } }: Pick<ShareCardModel, "size" | "flyover">): FlyoverSetup => ({ size, opening, detail, row });

interface Shot { points: Point[]; shares: number[]; from: View; to: View }
/** Computed once per route and setup: every frame asks for it. */
const shots = new WeakMap<object, Map<string, Shot>>();

function shotOf(place: RunPlace, route: readonly (readonly [number, number])[], { size, opening, detail, row }: FlyoverSetup): Shot {
  const { north, south, west, east } = place.frame;
  const key = `${size} ${opening} ${detail} ${row} ${place.province.iso} ${north} ${south} ${west} ${east}`;
  let cache = shots.get(route);
  if (!cache) shots.set(route, cache = new Map());
  let shot = cache.get(key);
  if (!shot) {
    const frame = SHARE_SIZES[size];
    // Two title lines are the most there can be, so the route is clear of the words whatever the title is.
    const { area } = flyoverLayout(size, 2, TITLE_SIZE, row);
    const top = area.top, sides = { left: FLYOVER_MARGIN, right: frame.width - FLYOVER_MARGIN };
    const from = opening === "country"
      ? fit(countryCorners(place.provinces), { ...sides, top, bottom: frame.height - 80 }, frame)
      : fit(provinceCorners(place.province), { ...sides, top: top + 40, bottom: frame.height - 140 }, frame);
    const points = placeRoute(route, place.frame);
    const flat = fit(points, area, frame);
    // Tilting shortens the route, which leaves room to come closer than the flat view; the fit then backs off as far as the route needs.
    const near = { ...flat, scale: Math.min(MAX_SCALE, flat.scale / Math.cos(PITCH * Math.PI / 180)) };
    shot = { points, shares: sharesOf(points), from, to: detail === "route" ? flat : tiltedView(points, near, area, frame) };
    cache.set(key, shot);
  }
  return shot;
}

// The timeline, in seconds of the drawing: opening, zoom, words, route.
const ZOOM = { from: 0.8, to: 3 };
const WORDS = { from: 2.2, to: 3 };
const DRAW = { from: 3, to: 6 };
const during = (seconds: number, { from, to }: { from: number; to: number }) => smooth((seconds - from) / (to - from));
const LIT: readonly number[] = [1];
/** Frame pixels the map's edge fades over where its tiles end. */
const EDGE_FADE = 24;

/** `drawn`: share of the route run by then. `words`: how far the words have faded in. */
export function flyoverMoment(progress: number) {
  const seconds = progress * SHARE_VIDEO.drawSeconds;
  return { close: during(seconds, ZOOM), words: during(seconds, WORDS), drawn: during(seconds, DRAW) };
}

export function flyoverAt(place: RunPlace, route: readonly (readonly [number, number])[], setup: FlyoverSetup, progress: number) {
  const { points, shares, from, to } = shotOf(place, route, setup);
  const moment = flyoverMoment(progress);
  const camera: Camera = { ...between(from, to, moment.close), pitch: setup.detail === "route" ? 0 : PITCH * moment.close };
  return { ...moment, camera, lit: LIT, points, shares };
}

/** The same camera the SVG draws the route with, for the map under it. */
export function flyoverScript(place: RunPlace, routeShape: ShareInput["routeShape"], options: ShareOptions): MapScript {
  const chosen = optionsInForce(options);
  const setup: FlyoverSetup = { size: chosen.size, opening: chosen.flyoverOpening, detail: chosen.flyoverDetail, row: chosen.secondary.some((metric) => metric !== null) };
  // A place is only ever found for a run with a Route Shape.
  const route = routeShape!.points;
  const theme = COLOR_THEMES[chosen.theme];
  return {
    key: `${setup.size} ${setup.opening} ${setup.detail} ${setup.row}`,
    seconds: SHARE_VIDEO.drawSeconds,
    viewAt: (seconds) => {
      const { camera, close, lit } = flyoverAt(place, route, setup, seconds / SHARE_VIDEO.drawSeconds);
      return { camera, close, lit, theme, detail: setup.detail };
    },
    fade: () => EDGE_FADE,
  };
}
