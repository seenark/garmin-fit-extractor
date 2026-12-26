// Pure Year Lines model: the Year Wrap input -> its runs, and a moment in seconds -> what is on screen. No DOM, no I/O.
import { formatNumber } from "../formatters";
import { fitRoute, type RouteBox } from "../share-card/styles/parts/route";
import { drawableRoutes, overlayFor, type SummaryRoute } from "../summary-card/model";
import type { WrapInput } from "./cards/contract";
import { isUpToToday, yearFacts, type WrapTotals } from "./model";
import type { LinesOptions } from "./options";

/** A Route Shape in frame pixels; lengths[i] is the distance along the line up to points[i]. */
export interface LinesPath { points: readonly (readonly [number, number])[]; lengths: readonly number[] }
export interface LinesRun { month: number /* 0..11 */; distanceMeters: number; timerSeconds: number; elevationGainMeters: number; path: LinesPath | null }
export interface LinesStory { year: number; runs: readonly LinesRun[]; totals: WrapTotals; rangeLabel: string }
export interface LiveLine { run: number; /** 0..1 of the line drawn, eased */ drawn: number; /** 1 = full accent .. 0 = gone */ glow: number }
export interface LinesMoment {
  /** runs[0..settled) have finished drawing and stay as ink lines. */
  settled: number;
  live: readonly LiveLine[]; // only runs with a path
  runCount: number; distanceMeters: number; timerSeconds: number; elevationGainMeters: number | null;
  /** Month name or the range, e.g. "AUG" or "JAN – DEC". */
  label: string;
  /** 0..1 accent tint of all settled lines during the finale. */
  flash: number;
  /** 0..1 fade-in of the text block over the first 0.8 s. */
  intro: number;
}

/** Where the lines are fitted. */
export const LINES_BOX: RouteBox = { x: 72, y: 200, width: 936, height: 880 };

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** Frame centres this close belong to one area. */
const AREA_METERS = 25_000;
const EARTH_METERS = 6_371_000;
/** Seconds after the lines finish: the flash and the still. */
const FINALE_SECONDS = 3.2;

const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const ease = (value: number) => 1 - (1 - clamp(value)) ** 3;

/** Great-circle distance between two [lat, lon] pairs in radians. */
function metersBetween([latA, lonA]: readonly [number, number], [latB, lonB]: readonly [number, number]): number {
  const h = Math.sin((latB - latA) / 2) ** 2 + Math.cos(latA) * Math.cos(latB) * Math.sin((lonB - lonA) / 2) ** 2;
  return 2 * EARTH_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The routes of the area with the most runs; ties go to the larger total distance, then the earlier run. */
function busiestArea(routes: readonly SummaryRoute[]): SummaryRoute[] {
  const radians = Math.PI / 180;
  const centres = routes.map(({ frame }) => [(frame.north + frame.south) / 2 * radians, (frame.west + frame.east) / 2 * radians] as const);
  let best: SummaryRoute[] = [], bestDistance = 0;
  for (const centre of centres) {
    const group = routes.filter((_, i) => metersBetween(centre, centres[i]!) <= AREA_METERS);
    const distance = group.reduce((sum, route) => sum + route.distanceMeters, 0);
    if (group.length > best.length || (group.length === best.length && distance > bestDistance)) { best = group; bestDistance = distance; }
  }
  return best;
}

/** The lines of `routes` on one picture, by route id. */
function pathsOf(routes: readonly SummaryRoute[]): Map<string, LinesPath> {
  const placed = overlayFor(routes)!.routes;
  const fitted = fitRoute(placed.flatMap((route) => route.points), LINES_BOX);
  let from = 0;
  return new Map(placed.map((route) => {
    const points = fitted.slice(from, from += route.points.length);
    let length = 0;
    const lengths = points.map(([x, y], i) => (length += i ? Math.hypot(x - points[i - 1]![0], y - points[i - 1]![1]) : 0));
    return [route.id, { points, lengths }];
  }));
}

/** Null when no run of the year is drawable. */
export function buildLines(input: WrapInput): LinesStory | null {
  const { rows, totals } = yearFacts(input);
  // The order buildSummaryModel sums in, so a full count equals the totals.
  const sorted = [...rows].sort((a, b) => (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0));
  const routes = drawableRoutes(sorted);
  if (routes.length === 0) return null;
  const paths = pathsOf(busiestArea(routes));
  const lastMonth = isUpToToday(input.year, input.today) ? Number(input.today.slice(5, 7)) - 1 : 11;
  return {
    year: input.year,
    totals,
    rangeLabel: lastMonth === 0 ? MONTHS[0]! : `${MONTHS[0]} – ${MONTHS[lastMonth]}`,
    runs: sorted.map((row) => ({
      month: Number(row.localDate.slice(5, 7)) - 1,
      distanceMeters: row.distanceMeters ?? 0,
      timerSeconds: row.timerTimeSeconds ?? 0,
      elevationGainMeters: row.elevationGainMeters ?? 0,
      path: paths.get(row.id) ?? null,
    })),
  };
}

export function linesAt(story: LinesStory, options: Pick<LinesOptions, "seconds" | "month">, seconds: number): LinesMoment {
  const { runs, totals } = story;
  const n = runs.length;
  const build = options.seconds - FINALE_SECONDS;
  const each = clamp(7 * build / n, 0.6, 1.5);
  // Set by the clock, not by each run's progress: rounding must not leave the last run unfinished.
  const complete = seconds >= build;
  const live: LiveLine[] = [];
  let settled = 0, runCount = 0, distanceMeters = 0, timerSeconds = 0, elevationGainMeters = 0;
  for (let i = 0; i < n; i++) {
    const start = n < 2 ? 0 : i / (n - 1) * (build - each);
    const elapsed = (seconds - start) / each;
    const progress = complete ? Math.max(1, elapsed) : elapsed;
    if (progress <= 0) break;
    const run = runs[i]!, grown = ease(progress);
    runCount++;
    distanceMeters += run.distanceMeters * grown;
    timerSeconds += run.timerSeconds * grown;
    elevationGainMeters += run.elevationGainMeters * grown;
    if (progress >= 1) settled = i + 1;
    const glow = clamp(1 - (progress - 1) / 0.55);
    if (run.path && glow > 0) {
      const p = Math.min(1, progress);
      live.push({ run: i, drawn: p * (2 - p), glow });
    }
  }
  const after = seconds - build;
  return {
    settled, live, runCount,
    distanceMeters: complete ? totals.distanceMeters : distanceMeters,
    timerSeconds: complete ? totals.timerSeconds : timerSeconds,
    elevationGainMeters: complete || totals.elevationGainMeters === null ? totals.elevationGainMeters : elevationGainMeters,
    label: options.month && !complete ? MONTHS[runs[Math.max(0, runCount - 1)]!.month]! : story.rangeLabel,
    flash: !complete ? 0 : after < 0.5 ? ease(after / 0.5) : 1 - 0.72 * ease((after - 0.5) / 1.4),
    intro: ease(seconds / 0.8),
  };
}

/** Splits the closing line on `*`: odd parts take the accent, so an unmatched `*` accents the rest. */
export function taglineParts(text: string): { text: string; accent: boolean }[] {
  return text.split("*").map((part, i) => ({ text: part, accent: i % 2 === 1 })).filter((part) => part.text);
}

/** Strings drawn on the picture and read by screen readers. */
export function linesFigures(moment: Pick<LinesMoment, "distanceMeters" | "timerSeconds" | "elevationGainMeters">, elevation: boolean): { label: string; value: string }[] {
  const minutes = Math.floor(moment.timerSeconds / 60);
  const figures = [
    { label: "ระยะรวม", value: `${formatNumber(Math.round(moment.distanceMeters / 1000))} km` },
    { label: "เวลารวม", value: `${formatNumber(Math.floor(minutes / 60))}h ${minutes % 60}m` },
  ];
  if (elevation && moment.elevationGainMeters !== null) figures.push({ label: "ความสูงสะสม", value: `${formatNumber(Math.round(moment.elevationGainMeters))} m` });
  return figures;
}
