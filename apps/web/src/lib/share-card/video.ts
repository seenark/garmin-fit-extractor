import type { Knots, ShareCardModel } from "./model";
import type { ShareMetric } from "./metrics";
import type { ShareFont, TextMeasure } from "./text";

const seconds = (time: string) => time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

/** Fraction of the distance covered at `progress` of the moving time, read from the cumulative splits; `progress` itself when they do not parse. */
export function distanceAt(splits: NonNullable<ShareCardModel["splits"]>, progress: number): number {
  const marks = splits.map((s) => [parseFloat(s.label), seconds(s.time)] as const);
  const [totalKm, totalTime] = marks[marks.length - 1]!;
  if (!(totalKm > 0 && totalTime > 0) || marks.some(([km, t]) => !Number.isFinite(km) || !Number.isFinite(t))) return progress;
  const target = progress * totalTime;
  let km0 = 0, t0 = 0;
  for (const [km, t] of marks) {
    if (target <= t) return (km0 + (t > t0 ? (target - t0) / (t - t0) : 1) * (km - km0)) / totalKm;
    km0 = km; t0 = t;
  }
  return 1;
}

/** `text` counted up to fraction `k` of its value, in the same format (clock or decimal). Other text is returned as is. */
export function countUp(text: string, k: number): string {
  if (k === 1) return text;
  if (/^\d+(:\d{2})+$/.test(text)) {
    const parts = text.split(":");
    let s = Math.floor(seconds(text) * k);
    const out: string[] = [];
    for (let i = 1; i < parts.length; i += 1) { out.unshift(String(s % 60).padStart(2, "0")); s = Math.floor(s / 60); }
    return [String(s), ...out].join(":");
  }
  if (/^\d[\d,]*(\.\d+)?$/.test(text)) {
    const decimals = text.split(".")[1]?.length ?? 0;
    return (parseFloat(text.replaceAll(",", "")) * k).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: text.includes(",") });
  }
  return text;
}

const interpolate = (knots: Knots, x: number): number => {
  const next = knots.findIndex(([kx]) => kx >= x);
  if (next <= 0) return knots[Math.max(next, 0)]![1];
  const [x0, y0] = knots[next - 1]!, [x1, y1] = knots[next]!;
  return x1 > x0 ? y0 + (x - x0) / (x1 - x0) * (y1 - y0) : y1;
};

/**
 * Share Video: ratio of what `metric` shows when `drawn` of the distance is covered to what the still shows; exactly 1 once whole.
 * Distance and timer are the totals so far, pace is the average so far; heart rate, power and cadence are the time-weighted averages so far
 * (never before `minFrac`, so the first seconds are not noise) and elevation gain is the climb so far. Averages without series data stay final.
 */
export function momentK(model: ShareCardModel, metric: ShareMetric, drawn: number): number {
  if (drawn >= 1) return 1;
  const { time, avg, gain, minFrac } = model.moment;
  const here = Math.max(drawn, 0), settled = Math.max(here, minFrac);
  const elapsed = (x: number) => time ? interpolate(time, x) : x;
  switch (metric) {
    case "distance": return here;
    case "timer": return elapsed(here);
    case "pace": return elapsed(settled) / settled;
    case "elevationGain": return gain ? interpolate(gain, here) : 1;
    default: { const curve = avg[metric]; return curve ? interpolate(curve, settled) : 1; }
  }
}

/** Dash attributes that show the first `drawn` fraction of a path; empty once it is whole. */
export const partialStroke = (drawn: number) => drawn < 1 ? ` pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="${(1 - drawn).toFixed(4)}"` : "";

/** Share Video: opacity of the already-drawn part of a route, and the length of the bright tail as a fraction of the route. */
export const DIM = .35, TAIL = .08;
const rounded = (value: number) => Math.round(value * 10) / 10;

/** Dash attributes that show only the newest stretch of a path (the last 8% of its length, clamped to what is drawn). */
export const tailStroke = (drawn: number) => {
  const length = Math.min(TAIL, drawn);
  return ` pathLength="1" stroke-dasharray="${length.toFixed(4)} 1" stroke-dashoffset="${(length - drawn).toFixed(4)}"`;
};

/** Point at `fraction` of the polyline's length. */
export function alongPolyline(points: readonly (readonly [number, number])[], fraction: number): [number, number] {
  const lengths = [0];
  for (let i = 1; i < points.length; i += 1) lengths.push(lengths[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]));
  const target = Math.min(1, Math.max(0, fraction)) * lengths[lengths.length - 1]!;
  let i = 1;
  while (i < points.length - 1 && lengths[i]! < target) i += 1;
  const span = lengths[i]! - lengths[i - 1]!;
  const t = span > 0 ? (target - lengths[i - 1]!) / span : 0;
  const [a, b] = [points[i - 1]!, points[i]!];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/**
 * Share Video: a Route Shape stroke while it draws. The drawn part is dimmed and its newest stretch (the comet tail) is redrawn bright on top,
 * so a run that returns over its own road still shows where the runner is. Whole (drawn >= 1) it is the plain stroke. `attrs` carries every
 * attribute but the dash.
 */
export function routeStroke(d: string, attrs: string, drawn: number): string {
  const path = (extra: string) => `<path d="${d}" ${attrs}${extra}/>`;
  if (drawn >= 1) return path("");
  return path(` opacity="${DIM}"${partialStroke(drawn)}`) + (drawn > 0 ? path(tailStroke(drawn)) : "");
}

/** Share Video: the head marker at the runner's current point, a filled dot with a soft halo, sized from the route's stroke width. Empty once the route is whole. */
export function routeHead(points: readonly (readonly [number, number])[], drawn: number, strokeWidth: number, fill: string, rim?: string): string {
  if (drawn >= 1 || drawn <= 0 || points.length < 2) return "";
  const [x, y] = alongPolyline(points, drawn);
  const at = `cx="${rounded(x)}" cy="${rounded(y)}"`;
  return `<g data-route-head=""><circle ${at} r="${rounded(strokeWidth * 2.6)}" fill="${fill}" fill-opacity=".3"/><circle ${at} r="${rounded(strokeWidth * 1.4)}" fill="${fill}"${rim ? ` stroke="${rim}" stroke-width="${rounded(strokeWidth * .45)}"` : ""}/></g>`;
}

/** `final` counted up to fraction `k`, sized so it is never wider than `final` at `size` (digit widths differ, e.g. "0:00:00" vs "2:20:46"). Layout stays the final value's. */
export function countFit(final: string, k: number, font: Omit<ShareFont, "size">, size: number, measure: TextMeasure): { text: string; size: number } {
  if (k === 1) return { text: final, size };
  const text = countUp(final, k);
  const width = measure(text, { ...font, size }), room = measure(final, { ...font, size });
  return { text, size: width > room ? size * room / width : size };
}

const clamp01 = (value: number) => value > 0 ? Math.min(1, value) : 0;

/** Share Video: the first fifth of the progress is the intro; the rest, rescaled to 0..1, drives the draw. Still (1) stays 1. */
export const drawPhase = (progress: number) => progress >= 1 ? 1 : clamp01((progress - .2) / .8);

/** Share Video intro: block `order` fades and rises into place. At progress 1 the markup is returned untouched. */
export function enter(progress: number, order: number, svg: string, rise = 48): string {
  const shown = clamp01((progress - order * .03) / .07);
  if (shown >= 1) return svg;
  return shown > 0 ? `<g opacity="${shown.toFixed(3)}" transform="translate(0 ${Math.round((1 - shown) * rise * 10) / 10})">${svg}</g>` : "";
}

type Splits = NonNullable<ShareCardModel["splits"]>;

/** Fraction of the distance at the end of split `index` (-1 = the start). */
export function splitMark(splits: Splits, index: number): number {
  if (index < 0) return 0;
  const total = parseFloat(splits[splits.length - 1]!.label);
  const km = parseFloat(splits[index]!.label);
  return total > 0 && Number.isFinite(km) ? km / total : (index + 1) / splits.length;
}

/** Share Video: 0..1, how far split `index` has been run when `drawn` of the distance is covered (a bar grows across its own km). */
export const splitGrown = (splits: Splits, drawn: number, index: number) =>
  drawn >= 1 ? 1 : clamp01((drawn - splitMark(splits, index - 1)) / (splitMark(splits, index) - splitMark(splits, index - 1)));

/** Share Video: 0..1, fades in once the run passes the end of split `index`. */
export const splitShown = (splits: Splits, drawn: number, index: number) =>
  drawn >= 1 ? 1 : clamp01((drawn - splitMark(splits, index)) / .02);

/** `markup` at `opacity`; untouched at 1, dropped at 0. */
export const fade = (opacity: number, markup: string) => opacity >= 1 ? markup : opacity > 0 ? `<g opacity="${opacity.toFixed(3)}">${markup}</g>` : "";
