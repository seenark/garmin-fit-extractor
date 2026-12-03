import type { ShareCardModel } from "./model";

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
