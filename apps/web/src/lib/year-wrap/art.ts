// Pure Year Art model: the year's routes in the cells around the runner's words, and a moment in seconds -> which are drawn. No DOM, no I/O.
import { isRaceRunType } from "../emblem";
import type { MapFrame } from "../share-card/map-context";
import type { RouteBox, RoutePoints } from "../share-card/styles/parts/route";
import { pickRoutes, RACE_RUN_TYPE } from "../summary-card/route-pick";
import type { WrapInput } from "./cards/contract";
import { clamp, pathOf, type LinesPath } from "./lines";
import { yearFacts, type WrapTotals } from "./model";

export interface ArtRun { localDate: string; distanceMeters: number; runTypeName: string | null; frame: MapFrame | null; shape: RoutePoints; label: string | null }
export interface ArtStory { year: number; runs: readonly ArtRun[]; totals: WrapTotals }
/** A route in its cell, with the box of the distance under it. */
export interface ArtMark { route: RouteBox; label: RouteBox; path: LinesPath; text: string | null }
export interface ArtMoment {
  /** Every route is drawn. */
  complete: boolean;
  /** marks[0..settled) have finished drawing. */
  settled: number;
  /** The marks being drawn, with the 0..1 share of each line. */
  live: readonly { mark: number; drawn: number }[];
}

const GRID = { columns: 5, rows: 8, y: 30, width: 1080, height: 1760 };
const REST_SECONDS = 1.2;

/** The words as drawn: at most four lines, blank ones dropped. */
export const artWords = (text: string): string[] => text.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 4);

/** Null when no run of the year has a Route Shape. */
export function buildArt(input: WrapInput): ArtStory | null {
  const { rows, totals } = yearFacts(input);
  const runs = rows.flatMap((row): ArtRun[] => row.routeShape ? [{
    localDate: row.localDate,
    distanceMeters: row.distanceMeters ?? 0,
    runTypeName: row.runType === null ? null : isRaceRunType(row.runType.name) ? RACE_RUN_TYPE : row.runType.name,
    frame: row.mapFrame.status === "available" ? row.mapFrame.frame : null,
    shape: row.routeShape.points,
    label: row.distanceMeters === null ? null : `${(row.distanceMeters / 1000).toFixed(1)} km`,
  }] : []);
  return runs.length === 0 ? null : { year: input.year, runs, totals };
}

const touches = (a: RouteBox, b: RouteBox) => a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;

/** The cells clear of the words, in the order they fill: the left and right edge columns first, then inward, top down. */
export function freeCells(words: readonly RouteBox[]): { route: RouteBox; label: RouteBox }[] {
  const width = GRID.width / GRID.columns;
  const height = GRID.height / GRID.rows;
  const cells = Array.from({ length: GRID.columns * GRID.rows }, (_, i) => {
    const column = i % GRID.columns;
    const row = Math.floor(i / GRID.columns);
    const x = column * width + 32;
    const y = GRID.y + row * height;
    const side = width - 64;
    return {
      order: Math.min(column, GRID.columns - 1 - column) * 100 + row * 2 + (column > (GRID.columns - 1) / 2 ? 1 : 0),
      route: { x, y: y + 14, width: side, height: side },
      label: { x, y: y + height - 44, width: side, height: 28 },
    };
  });
  return cells
    .filter(({ route, label }) => !words.some((box) => touches(route, box) || touches(label, box)))
    .sort((a, b) => a.order - b.order);
}

/** One mark per free cell while there are runs to show, in the order they are drawn. */
export function layoutArt(story: ArtStory, words: readonly RouteBox[]): ArtMark[] {
  const cells = freeCells(words);
  return pickRoutes(story.runs, cells.length).map((run, i) => {
    const { route, label } = cells[i]!;
    return { route, label, path: pathOf(run.shape, route), text: run.label };
  });
}

/** Draws `count` marks one after another, overlapping, and holds the last 1.2 s. */
export function artAt(count: number, options: { seconds: number }, seconds: number): ArtMoment {
  const build = options.seconds - REST_SECONDS;
  if (seconds >= build) return { complete: true, settled: count, live: [] };
  const each = clamp(7 * build / count, 0.6, 1.5);
  const live: { mark: number; drawn: number }[] = [];
  let settled = 0;
  for (let i = 0; i < count; i++) {
    const progress = (seconds - (count < 2 ? 0 : i / (count - 1) * (build - each))) / each;
    if (progress <= 0) break;
    if (progress >= 1) settled = i + 1;
    else live.push({ mark: i, drawn: progress * (2 - progress) });
  }
  return { complete: false, settled, live };
}
