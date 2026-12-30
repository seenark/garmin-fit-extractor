// Pure Year Races model: the year's Races on the map, the camera and captions at a moment, and the layout of the ending. No DOM, no I/O.
import { isRaceRunType } from "../emblem";
import { formatNumber } from "../formatters";
import {
  between, bounds, countryCorners, fit, lonLat, mercatorX, mercatorY, PITCH, placeRoute, project, provinceCorners, sharesOf, smooth, tiltedView,
  type Camera, type Point, type View,
} from "../real-map/camera";
import { formatShareTimer } from "../share-card/metrics";
import { thaiDay } from "../summary-card/model";
import type { RaceName } from "../summary-card/summary-api";
import { STORY_SIZE, type WrapInput } from "./cards/contract";
import { clamp } from "./lines";
import { yearFacts } from "./model";
import type { RacesOptions } from "./options";
import { overlaps, type Box } from "./provinces";
import { provinceAt, type Cell, type Province, type ProvinceMap } from "./provinces-map";

export interface Race {
  id: string; localDate: string; raceName: RaceName | null;
  distanceMeters: number | null; timerSeconds: number | null;
  province: Province; points: readonly Point[]; /** 0..1 share of the line at each point */ shares: readonly number[];
}
export interface RacesStory { year: number; map: ProvinceMap; races: readonly Race[]; /** In the order first raced. */ provinces: readonly Province[]; distanceMeters: number }
export interface RacesCaption { race: number; alpha: number; distanceMeters: number | null; timerSeconds: number | null }
export interface RacesMoment {
  camera: Camera;
  /** The Race on or being travelled to; null on the opening. */
  race: number | null;
  /** How many Races have been drawn whole: races[0..done). */
  done: number;
  /** 0..1 of the current Race's line, eased. */
  drawn: number;
  /** 0..1: how strongly the current Race's province has lit up. */
  lit: number;
  /** One, or two while one fades into the next. */
  captions: readonly RacesCaption[];
  /** 0 on the country and on the ending, 1 among the Races: how much the map is seen as the place around a route. */
  close: number;
  /** Seconds since the camera reached the ending; negative before. */
  ending: number;
}
export interface EndingRoute { race: number; points: readonly (readonly [number, number])[] }
export interface EndingLayout { routes: readonly EndingRoute[]; labels: readonly { province: Province; box: Box; /** Baseline-centre anchor */ x: number; y: number }[] }

/** Null when no Race qualifies: a Race with a Route Shape and a map frame that started in a province. */
export function buildRaces(input: WrapInput, map: ProvinceMap): RacesStory | null {
  const races: Race[] = [];
  for (const row of yearFacts(input).rows) {
    const shape = row.routeShape?.points;
    if (!row.runType || !isRaceRunType(row.runType.name) || row.mapFrame.status !== "available" || !shape?.[0]) continue;
    const { frame } = row.mapFrame;
    const province = provinceAt(map, ...lonLat(shape[0], frame));
    if (!province) continue;
    const points = placeRoute(shape, frame);
    races.push({
      id: row.id, localDate: row.localDate, raceName: row.raceName ?? null,
      distanceMeters: row.distanceMeters, timerSeconds: row.timerTimeSeconds,
      province, points, shares: sharesOf(points),
    });
  }
  if (races.length === 0) return null;
  // Stable: Races of one day keep the order the API returns.
  races.sort((a, b) => a.localDate.localeCompare(b.localDate));
  return {
    year: input.year, map, races,
    provinces: [...new Set(races.map((race) => race.province))],
    distanceMeters: races.reduce((sum, race) => sum + (race.distanceMeters ?? 0), 0),
  };
}

// Timeline, in seconds. A Race's seconds split into glide, draw and hold; the first Race's glide is the zoom from the country.
const OPENING = 1.2;
const FIRST_ZOOM = 2.6;
const LAST_ZOOM = 2.4;
/** How long the ending stands. */
export const ENDING_SECONDS = 4.5;
const SPLIT = { glide: 2.8, draw: 2, hold: 0.7 };
const SPLIT_SUM = SPLIT.glide + SPLIT.draw + SPLIT.hold;
const CAPTION_IN = 0.5;
const CAPTION_OUT = 0.4;
/** The caption arrives in this last share of its Race's travel. */
const CAPTION_LEAD = 0.4;
const LIGHT_SECONDS = 0.6;

function timeline(count: number, seconds: number) {
  const glide = seconds * SPLIT.glide / SPLIT_SUM, draw = seconds * SPLIT.draw / SPLIT_SUM;
  const start = (i: number) => (i ? OPENING + FIRST_ZOOM + i * seconds - glide : OPENING);
  return { glide, draw, start, endAt: start(count) };
}

export function racesSeconds({ races }: Pick<RacesStory, "races">, { secondsPerRace }: Pick<RacesOptions, "secondsPerRace">): number {
  return timeline(races.length, secondsPerRace).endAt + LAST_ZOOM + ENDING_SECONDS;
}

/** Tall enough that the country view shows no further east than the map's tiles reach, and clear of the title. */
const COUNTRY_BOX = { left: 90, top: 270, right: 990, bottom: 1810 };
const RACE_BOX = { left: 130, top: 360, right: 950, bottom: 1290 };
/** A tilted route may spread this far before its view widens. */
const TILT_BOX = { left: 90, top: 330, right: 990, bottom: 1330 };
const END_BOX = { left: 110, top: 440, right: 970, bottom: 1400 };

interface Views { country: View; end: View; flat: readonly View[]; tilted: readonly View[] }
const cache = new WeakMap<RacesStory, Views>();

/** Computed once per story: every frame asks for them. */
function viewsOf(story: RacesStory): Views {
  let views = cache.get(story);
  if (!views) {
    const flat = story.races.map((race) => fit(race.points, RACE_BOX, STORY_SIZE));
    views = {
      country: fit(countryCorners(story.map), COUNTRY_BOX, STORY_SIZE),
      end: fit(story.provinces.flatMap(provinceCorners), END_BOX, STORY_SIZE),
      flat,
      tilted: story.races.map((race, i) => tiltedView(race.points, flat[i]!, TILT_BOX, STORY_SIZE)),
    };
    cache.set(story, views);
  }
  return views;
}

const RHO = 1.3;

/** Van Wijk and Nuij: the smoothest path between two views, rising only as far as the distance needs. */
function fly(a: View, b: View, t: number): View {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const dx = b.x - a.x, dy = b.y - a.y, distance = Math.hypot(dx, dy);
  // Under a pixel apart there is nowhere to fly, and the path's formulas divide by the distance.
  if (distance * Math.max(a.scale, b.scale) < 1) return between(a, b, t);
  const w0 = STORY_SIZE.width / a.scale, w1 = STORY_SIZE.width / b.scale;
  const r = (w: number, sign: 1 | -1) => -Math.asinh((w1 * w1 - w0 * w0 + sign * RHO ** 4 * distance ** 2) / (2 * w * RHO ** 2 * distance));
  const r0 = r(w0, 1), length = (r(w1, -1) - r0) / RHO;
  const at = t * length * RHO;
  // sinh(at) / cosh(at + r0) is the textbook cosh·tanh − sinh without its cancellation.
  const along = w0 * Math.sinh(at) / (RHO ** 2 * distance * Math.cosh(at + r0));
  return { x: a.x + along * dx, y: a.y + along * dy, scale: STORY_SIZE.width * Math.cosh(at + r0) / (w0 * Math.cosh(r0)) };
}

export function racesAt(story: RacesStory, options: Pick<RacesOptions, "secondsPerRace" | "detail">, seconds: number): RacesMoment {
  const { races } = story;
  const count = races.length;
  const { glide, draw, start, endAt } = timeline(count, options.secondsPerRace);
  const views = viewsOf(story);
  const pitched = options.detail !== "route";
  const stops = pitched ? views.tilted : views.flat;
  const pitch = pitched ? PITCH : 0;
  const ending = seconds - endAt - LAST_ZOOM;
  const caption = (race: number, alpha: number, drawn: number): RacesCaption => {
    const { distanceMeters, timerSeconds } = races[race]!;
    return { race, alpha, distanceMeters: distanceMeters === null ? null : distanceMeters * drawn, timerSeconds: timerSeconds === null ? null : timerSeconds * drawn };
  };

  if (seconds < OPENING) return { camera: { ...views.country, pitch: 0 }, race: null, done: 0, drawn: 0, lit: 0, captions: [], close: 0, ending };

  if (seconds >= endAt) {
    const out = smooth((seconds - endAt) / LAST_ZOOM);
    const alpha = 1 - (seconds - endAt) / CAPTION_OUT;
    return {
      camera: { ...between(stops[count - 1]!, views.end, out), pitch: pitch * (1 - out) },
      race: count - 1, done: count, drawn: 1, lit: 1,
      captions: alpha > 0 ? [caption(count - 1, alpha, 1)] : [], close: 1 - out, ending,
    };
  }

  let i = 0;
  while (i < count - 1 && seconds >= start(i + 1)) i++;
  const since = seconds - start(i);
  const travel = i ? glide : FIRST_ZOOM;
  const moved = smooth(since / travel);
  const drawn = smooth((since - travel) / draw);

  const captions: RacesCaption[] = [];
  if (i && since < CAPTION_OUT) captions.push(caption(i - 1, 1 - since / CAPTION_OUT, 1));
  const alpha = clamp((since - travel * (1 - CAPTION_LEAD)) / CAPTION_IN);
  if (alpha > 0) captions.push(caption(i, alpha, drawn));

  return {
    camera: i ? { ...fly(stops[i - 1]!, stops[i]!, moved), pitch } : { ...between(views.country, stops[0]!, moved), pitch: pitch * moved },
    race: i, done: drawn >= 1 ? i + 1 : i, drawn, lit: clamp(since / LIGHT_SECONDS), captions, close: i ? 1 : moved, ending,
  };
}

/** Where routes and province names may go on the ending: under the counter, above the figures. */
const ENDING_AREA = { x: 60, y: 270, width: 960, height: 1250 };
const SIDE = { min: 100, max: 220, floor: 24 };
const GROUP_GAP = 16;
const LABEL_HEIGHT = 40;
const LABEL_PAD = 12;
const LABEL_BASELINE = 30;
const LATTICE = 10;

// The dotted map's grid, as scripts/build-provinces.ts lays it.
const cellPoint = ({ column, row }: Cell): Point =>
  [mercatorX(97.3 + (column + 0.5) * 0.125 / Math.cos(13 * Math.PI / 180)), mercatorY(20.5 - (row + 0.5) * 0.125)];

/** The box of this size inside the ending area, clear of `taken`, whose centre is nearest (x, y); null when there is no room. */
function nearestFree(width: number, height: number, x: number, y: number, taken: readonly Box[]): Box | null {
  const right = ENDING_AREA.x + ENDING_AREA.width - width, bottom = ENDING_AREA.y + ENDING_AREA.height - height;
  const free = (box: Box) => !taken.some((other) => overlaps(box, other));
  const wanted = { x: clamp(x - width / 2, ENDING_AREA.x, right), y: clamp(y - height / 2, ENDING_AREA.y, bottom), width, height };
  if (free(wanted)) return wanted;
  let found: Box | null = null, best = Infinity;
  for (let top = ENDING_AREA.y; top <= bottom; top += LATTICE) {
    for (let left = ENDING_AREA.x; left <= right; left += LATTICE) {
      const distance = (left + width / 2 - x) ** 2 + (top + height / 2 - y) ** 2;
      if (distance >= best) continue;
      const box = { x: left, y: top, width, height };
      if (free(box)) { found = box; best = distance; }
    }
  }
  return found;
}

/** Enlarged routes and province names on the ending, in frame pixels. `widths[i]` is the drawn width of `story.provinces[i]`'s name. */
export function layoutEnding(story: RacesStory, widths: readonly number[]): EndingLayout {
  const camera: Camera = { ...viewsOf(story).end, pitch: 0 };
  const routes: EndingRoute[] = [];
  const groups: Box[] = [];
  const drawn: Box[] = [];
  for (const province of story.provinces) {
    const members = story.races.flatMap((race, i) => (race.province === province ? [i] : []));
    const [northWest, southEast] = provinceCorners(province) as [Point, Point];
    const wide = (southEast[0] - northWest[0]) * camera.scale, high = (southEast[1] - northWest[1]) * camera.scale;
    const tall = high > wide;
    const cells = province.cells.map((cell) => project(camera, cellPoint(cell), STORY_SIZE));
    const cx = cells.reduce((sum, [x]) => sum + x, 0) / cells.length, cy = cells.reduce((sum, [, y]) => sum + y, 0) / cells.length;
    // More than three routes share the room three would take.
    let side = clamp(0.62 * Math.min(wide, high), SIDE.min, SIDE.max) * Math.min(1, Math.sqrt(3 / members.length));
    for (;;) {
      const gap = Math.max(8, side * 0.12);
      const room = tall ? ENDING_AREA.height : ENDING_AREA.width;
      const line = Math.min(members.length, Math.max(1, Math.floor((room + gap) / (side + gap))));
      const lines = Math.ceil(members.length / line);
      const span = (n: number) => n * side + (n - 1) * gap;
      const width = span(tall ? lines : line), height = span(tall ? line : lines);
      let box = nearestFree(width, height, cx, cy, groups);
      if (!box && side > SIDE.floor) { side *= 0.85; continue; }
      box ??= { x: clamp(cx - width / 2, ENDING_AREA.x, ENDING_AREA.x + ENDING_AREA.width - width), y: clamp(cy - height / 2, ENDING_AREA.y, ENDING_AREA.y + ENDING_AREA.height - height), width, height };
      groups.push({ x: box.x - GROUP_GAP, y: box.y - GROUP_GAP, width: width + 2 * GROUP_GAP, height: height + 2 * GROUP_GAP });
      members.forEach((race, j) => {
        const at = j % line, row = Math.floor(j / line);
        // A short last line is centred under the full ones.
        const along = (at + (line - Math.min(line, members.length - row * line)) / 2) * (side + gap), across = row * (side + gap);
        const middleX = box.x + (tall ? across : along) + side / 2, middleY = box.y + (tall ? along : across) + side / 2;
        const { points } = story.races[race]!;
        const { left, top, right, bottom } = bounds(points);
        const span = Math.max(right - left, bottom - top);
        const scale = span ? side / span : 0;
        const placed = points.map(([x, y]) => [middleX + (x - (left + right) / 2) * scale, middleY + (y - (top + bottom) / 2) * scale] as const);
        routes.push({ race, points: placed });
        const own = bounds(placed);
        drawn.push({ x: own.left - 6, y: own.top - 6, width: own.right - own.left + 12, height: own.bottom - own.top + 12 });
      });
      break;
    }
  }
  const labels = story.provinces.map((province, i) => {
    const group = groups[i]!;
    const width = widths[i]! + LABEL_PAD;
    const x = group.x + group.width / 2, y = group.y + group.height - GROUP_GAP + 8 + LABEL_HEIGHT / 2;
    // Every province raced in is named, even on a frame with no room left.
    const box = nearestFree(width, LABEL_HEIGHT, x, y, drawn) ?? { x: x - width / 2, y: y - LABEL_HEIGHT / 2, width, height: LABEL_HEIGHT };
    drawn.push(box);
    return { province, box, x: box.x + box.width / 2, y: box.y + LABEL_BASELINE };
  });
  return { routes: routes.sort((a, b) => a.race - b.race), labels };
}

/** The picture in words, every Race included. */
export function racesSummary({ year, races, provinces, distanceMeters }: RacesStory, { time }: Pick<RacesOptions, "time">): string {
  return [
    `สนามที่ไปแข่ง ${year}: ${races.length} สนาม`,
    `${provinces.length} จังหวัด`,
    `${formatNumber(Math.round(distanceMeters / 1000))} km`,
    ...races.map((race) => [
      race.raceName ? `${race.raceName.name} ${race.province.name}` : race.province.name,
      thaiDay(race.localDate),
      race.distanceMeters === null ? "" : `${formatNumber(race.distanceMeters / 1000)} km`,
      time && race.timerSeconds !== null ? formatShareTimer(race.timerSeconds) : "",
    ].filter(Boolean).join(" ")),
  ].join(", ");
}
