import type { ShareCardModel } from "./model";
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
  if (k >= 1) return text;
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

/** Dash attributes that show the first `drawn` fraction of a path; empty once it is whole. */
export const partialStroke = (drawn: number) => drawn < 1 ? ` pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="${(1 - drawn).toFixed(4)}"` : "";

/** `final` counted up to fraction `k`, sized so it is never wider than `final` at `size` (digit widths differ, e.g. "0:00:00" vs "2:20:46"). Layout stays the final value's. */
export function countFit(final: string, k: number, font: Omit<ShareFont, "size">, size: number, measure: TextMeasure): { text: string; size: number } {
  const text = countUp(final, k);
  if (text === final) return { text, size };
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
