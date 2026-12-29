// Pure Year Lines model: the Year Wrap input -> its runs, and a moment in seconds -> what is on screen. No DOM, no I/O.
import { isRaceRunType } from "../emblem";
import { formatNumber } from "../formatters";
import { fitRoute, type RouteBox, type RoutePoints } from "../share-card/styles/parts/route";
import type { WrapInput } from "./cards/contract";
import { isUpToToday, yearFacts, type WrapTotals } from "./model";
import type { ColorTheme } from "../share-card/themes";
import type { LinesOptions } from "./options";

/** A Route Shape in frame pixels; lengths[i] is the distance along the line up to points[i]. */
export interface LinesPath { points: readonly (readonly [number, number])[]; lengths: readonly number[] }
export interface LinesRun { localDate: string; month: number /* 0..11 */; distanceMeters: number; timerSeconds: number; elevationGainMeters: number; /** Drawn in its own colour and kept. */ race: boolean; path: LinesPath | null }
export interface LinesStory { year: number; runs: readonly LinesRun[]; totals: WrapTotals; rangeLabel: string }
export interface LiveLine { run: number; /** 0..1 of the line drawn, eased */ drawn: number; /** 1 = full accent .. 0 = gone */ glow: number }
/** How far the year has been drawn at one moment. */
export interface PlayedRuns {
  /** Every run is drawn and the counters hold the exact totals. */
  complete: boolean;
  /** runs[0..settled) have finished drawing and stay as ink lines. */
  settled: number;
  live: readonly LiveLine[]; // only runs with a path
  runCount: number; distanceMeters: number; timerSeconds: number; elevationGainMeters: number | null;
}
export interface LinesMoment extends PlayedRuns {
  /** Month name or the range, e.g. "AUG" or "JAN – DEC". */
  label: string;
  /** 0..1 accent tint of all settled lines during the finale. */
  flash: number;
  /** 0..1 fade-in of the text block over the first 0.8 s. */
  intro: number;
}

/** Every line fills this box on its own, so runs from different places pile up. */
export const LINES_BOX: RouteBox = { x: 72, y: 200, width: 936, height: 880 };

export const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** Seconds after the lines finish: the flash and the still. */
const FINALE_SECONDS = 3.2;

export const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));
export const ease = (value: number) => 1 - (1 - clamp(value)) ** 3;

/** A Route Shape scaled to fill `box`, its proportions kept. */
export function pathOf(shape: RoutePoints, box: RouteBox): LinesPath {
  const points = fitRoute(shape, box);
  let length = 0;
  const lengths = points.map(([x, y], i) => (length += i ? Math.hypot(x - points[i - 1]![0], y - points[i - 1]![1]) : 0));
  return { points, lengths };
}

/** Null when no run of the year has a Route Shape. `boxOf` gives the box a line fills, from its month, its place among the runs with a Route Shape in date order, and how many those are. */
export function buildLines(input: WrapInput, boxOf: (month: number, route: number, routes: number) => RouteBox = () => LINES_BOX): LinesStory | null {
  const { rows, totals } = yearFacts(input);
  // The order buildSummaryModel sums in, so a full count equals the totals.
  const sorted = [...rows].sort((a, b) => (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0));
  const routes = sorted.filter((row) => row.routeShape).length;
  if (routes === 0) return null;
  let route = 0;
  const lastMonth = isUpToToday(input.year, input.today) ? Number(input.today.slice(5, 7)) - 1 : 11;
  return {
    year: input.year,
    totals,
    rangeLabel: lastMonth === 0 ? MONTHS[0]! : `${MONTHS[0]} – ${MONTHS[lastMonth]}`,
    runs: sorted.map((row) => {
      const month = Number(row.localDate.slice(5, 7)) - 1;
      return {
        localDate: row.localDate,
        month,
        distanceMeters: row.distanceMeters ?? 0,
        timerSeconds: row.timerTimeSeconds ?? 0,
        elevationGainMeters: row.elevationGainMeters ?? 0,
        race: row.runType !== null && isRaceRunType(row.runType.name),
        path: row.routeShape && pathOf(row.routeShape.points, boxOf(month, route++, routes)),
      };
    }),
  };
}

/** Draws the runs one after another, overlapping, over the first `build` seconds. */
export function playRuns({ runs, totals }: LinesStory, build: number, seconds: number): PlayedRuns {
  const n = runs.length;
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
  return {
    complete, settled, live, runCount,
    distanceMeters: complete ? totals.distanceMeters : distanceMeters,
    timerSeconds: complete ? totals.timerSeconds : timerSeconds,
    elevationGainMeters: complete || totals.elevationGainMeters === null ? totals.elevationGainMeters : elevationGainMeters,
  };
}

export function linesAt(story: LinesStory, options: Pick<LinesOptions, "seconds" | "month">, seconds: number): LinesMoment {
  const build = options.seconds - FINALE_SECONDS;
  const played = playRuns(story, build, seconds);
  const after = seconds - build;
  return {
    ...played,
    label: options.month && !played.complete ? MONTHS[story.runs[Math.max(0, played.runCount - 1)]!.month]! : story.rangeLabel,
    flash: !played.complete ? 0 : after < 0.5 ? ease(after / 0.5) : 1 - 0.72 * ease((after - 0.5) / 1.4),
    intro: ease(seconds / 0.8),
  };
}

/** One colour per race: hues spread evenly around the wheel, leaving out the accent every other run is drawn in. */
export function raceColors({ accent, tone }: Pick<ColorTheme, "accent" | "tone">, count: number): string[] {
  const [r, g, b] = [1, 3, 5].map((i) => (parseInt(accent.slice(i, i + 2), 16) / 255) ** 2.2) as [number, number, number];
  // OKLab, for the accent's hue only.
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  const hue = Math.atan2(0.026 * l + 0.7828 * m - 0.8087 * s, 1.978 * l - 2.4286 * m + 0.4506 * s) * 180 / Math.PI;
  const shade = tone === "dark" ? "0.78 0.17" : "0.52 0.19";
  return Array.from({ length: count }, (_, i) => `oklch(${shade} ${((hue + 360 * (i + 1) / (count + 1) + 360) % 360).toFixed(1)})`);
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
