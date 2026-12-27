// Pure Year Months model: the year's routes in twelve month cells, then on a globe. No DOM, no I/O.
import { fitRoute, type RouteBox, type RoutePoints } from "../share-card/styles/parts/route";
import type { WrapInput } from "./cards/contract";
import { buildLines, clamp, ease, MONTHS, playRuns, type LinesRun, type LinesStory, type PlayedRuns } from "./lines";
import type { MonthsOptions } from "./options";

export type Vec3 = readonly [number, number, number];
export interface MonthsMoment extends PlayedRuns {
  /** The month being drawn, 0..11; null once the year is complete. */
  month: number | null;
  /** 0..1 fade-in of the unit after the final distance. */
  unit: number;
  /** 0..1 of the globe in place of the month cells. */
  globe: number;
  /** Turn of the globe in radians; 0 faces the longest route. */
  yaw: number;
}

const GRID = { x: 72, y: 340, column: 312, row: 236 };
/** Seconds the full grid rests before the globe, or before the end. */
const GRID_REST = 1.2;
const GLOBE_SECONDS = 4;
/** The globe is drawn whole on every frame, so its routes share a budget of points: past 200 routes each keeps fewer. */
const GLOBE_POINTS = { route: 96, all: 19_200 };

/** Top-left corner of a month's cell, where its name goes. */
export const monthCell = (month: number) => ({ x: GRID.x + (month % 3) * GRID.column, y: GRID.y + Math.floor(month / 3) * GRID.row });
/** Every route of a month fills this box on its own, beside the month's name. */
export function monthBox(month: number): RouteBox {
  const { x, y } = monthCell(month);
  return { x: x + 78, y, width: GRID.column - 92, height: GRID.row - 18 };
}

/** Null when no run of the year has a Route Shape. */
export const buildMonths = (input: WrapInput): LinesStory | null => buildLines(input, monthBox);

export function monthsAt(story: LinesStory, options: Pick<MonthsOptions, "seconds" | "globe">, seconds: number): MonthsMoment {
  const build = options.seconds - GRID_REST - (options.globe ? GLOBE_SECONDS : 0);
  const played = playRuns(story, build, seconds);
  const after = seconds - build - GRID_REST;
  const globe = options.globe ? clamp(after / 0.7) : 0;
  return {
    ...played,
    month: played.complete ? null : story.runs[Math.max(0, played.runCount - 1)]!.month,
    unit: played.complete ? ease((seconds - build) / 0.5) : 0,
    globe: globe * globe * (3 - 2 * globe),
    yaw: -1.5 * (1 - ease(after / GLOBE_SECONDS)),
  };
}

const longest = (runs: readonly LinesRun[]) => runs.reduce((best, run) => (run.distanceMeters > best.distanceMeters ? run : best));
const routed = (story: LinesStory) => story.runs.filter((run) => run.path !== null);

/** Title and details of the route the globe stops at. A longer run without a route makes it only the longest route. */
export function longestCaption(story: LinesStory, elevation: boolean): [string, string] {
  const run = longest(routed(story));
  const details = [`${Number(run.localDate.slice(8))} ${MONTHS[run.month]}`, `${(run.distanceMeters / 1000).toFixed(1)} KM`];
  const climbed = Math.round(run.elevationGainMeters);
  if (elevation && climbed > 0) details.push(`+${climbed.toLocaleString("en-US")} M`);
  return [run.distanceMeters < longest(story.runs).distanceMeters ? "LONGEST ROUTE" : "LONGEST RUN", details.join(" · ")];
}

/** Lays a route on the unit sphere around `center`, `reach` radians from its middle to its longer edges, keeping distances from the middle and about `limit` points. */
function wrap(points: RoutePoints, center: Vec3, reach: number, limit: number): Vec3[] {
  const [cx, cy, cz] = center;
  const step = Math.max(1, Math.ceil(points.length / limit));
  const kept = points.filter((_, i) => i % step === 0 || i === points.length - 1);
  // East and north at the center. No center sits on a pole, so `flat` is never 0.
  const flat = Math.hypot(cx, cz);
  const east: Vec3 = [cz / flat, 0, -cx / flat];
  const north: Vec3 = [-cy * cx / flat, flat, -cy * cz / flat];
  return fitRoute(kept, { x: -reach, y: -reach, width: 2 * reach, height: 2 * reach }).map(([u, v]) => {
    const angle = Math.hypot(u, v);
    const along = angle === 0 ? 1 : Math.sin(angle) / angle;
    const at = (axis: 0 | 1 | 2) => center[axis] * Math.cos(angle) + (east[axis] * u - north[axis] * v) * along;
    return [at(0), at(1), at(2)] as const;
  });
}

/** Every route on a unit sphere: the longest one large and facing the viewer at yaw 0, the others spread evenly. */
export function buildGlobe(story: LinesStory): { longest: Vec3[]; others: Vec3[][] } {
  const runs = routed(story);
  const best = longest(runs);
  const others = runs.filter((run) => run !== best);
  const reach = clamp(3.4 / Math.sqrt(runs.length), 0.42, 0.8);
  const limit = Math.min(GLOBE_POINTS.route, GLOBE_POINTS.all / runs.length);
  return {
    longest: wrap(best.path!.points, [0, 0, 1], 0.95, GLOBE_POINTS.route),
    // A golden-angle spiral from pole to pole.
    others: others.map((run, i) => {
      const y = 1 - 2 * (i + 0.5) / others.length;
      const ring = Math.sqrt(1 - y * y);
      const turn = i * Math.PI * (3 - Math.sqrt(5));
      return wrap(run.path!.points, [ring * Math.cos(turn), y, ring * Math.sin(turn)], reach, limit);
    }),
  };
}
