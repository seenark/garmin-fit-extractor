// Pure Year Grid model: a cell per Route Shape of the year, in date order. No DOM, no I/O.
import type { WrapInput } from "./cards/contract";
import type { ColorTheme } from "../share-card/themes";
import { buildLines, ease, MONTHS, playRuns, type LinesRun, type LinesStory, type PlayedRuns } from "./lines";
import type { GridOptions } from "./options";

export interface GridStory extends LinesStory {
  /** Side of a square cell in frame pixels. */
  cell: number;
  /** The runs that keep the accent: every race, or else the longest run. */
  highlights: ReadonlySet<LinesRun>;
}
export interface GridMoment extends PlayedRuns {
  /** The date of the latest started run, e.g. "SEP 10", then the range of months. */
  label: string;
  /** 0..1 fade-in of the unit after the final distance. */
  unit: number;
}

/** Where the cells go. */
export const GRID_AREA = { x: 72, y: 282, width: 936, height: 1140 };
const MIN_COLUMNS = 5;
const ROUTE_SHARE = 0.72;
const FINALE_SECONDS = 2;

/** The square cell of the `route`th of `routes` routes, in the fewest columns that hold them all inside the area. */
export function gridCell(route: number, routes: number): { x: number; y: number; side: number } {
  let columns = MIN_COLUMNS;
  while (Math.ceil(routes / columns) * GRID_AREA.width / columns > GRID_AREA.height) columns++;
  const side = GRID_AREA.width / columns;
  return { x: GRID_AREA.x + (route % columns) * side, y: GRID_AREA.y + Math.floor(route / columns) * side, side };
}

/** Null when no run of the year has a Route Shape. */
export function buildGrid(input: WrapInput): GridStory | null {
  let cell = 0;
  const story = buildLines(input, (_month, route, routes) => {
    const { x, y, side } = gridCell(route, routes);
    cell = side;
    const inset = side * (1 - ROUTE_SHARE) / 2;
    return { x: x + inset, y: y + inset, width: side * ROUTE_SHARE, height: side * ROUTE_SHARE };
  });
  if (!story) return null;
  const routed = story.runs.filter((run) => run.path);
  const races = routed.filter((run) => run.race);
  const highlights = new Set(races.length > 0 ? races : [routed.reduce((best, run) => (run.distanceMeters > best.distanceMeters ? run : best))]);
  return { ...story, cell, highlights };
}

/** The accent, or the second accent in a theme whose accent is almost its ink, where a highlighted line would not show. */
export function highlightColor({ ink, accent, accent2 }: Pick<ColorTheme, "ink" | "accent" | "accent2">): string {
  const fromInk = (color: string) => Math.hypot(...[1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) - parseInt(ink.slice(i, i + 2), 16)));
  return fromInk(accent) < 60 && fromInk(accent2) > fromInk(accent) ? accent2 : accent;
}

export function gridAt(story: GridStory, options: Pick<GridOptions, "seconds">, seconds: number): GridMoment {
  const build = options.seconds - FINALE_SECONDS;
  const played = playRuns(story, build, seconds);
  const latest = story.runs[Math.max(0, played.runCount - 1)]!;
  return {
    ...played,
    label: played.complete ? story.rangeLabel : `${MONTHS[latest.month]} ${Number(latest.localDate.slice(8, 10))}`,
    unit: played.complete ? ease((seconds - build) / 0.5) : 0,
  };
}
