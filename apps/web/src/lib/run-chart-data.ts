import type { RunSeriesPoint, RunView } from "./runs-types";

export type RunChartMetric = "pace" | "heartRate" | "power" | "cadence" | "elevation";
export interface RunChartRow {
  seconds: number;
  pace: number | null;
  heartRate: number | null;
  power: number | null;
  cadence: number | null;
  elevation: number | null;
}
export interface RunChartData {
  /** Chart rows; an all-null row separates two server lines so the plot breaks there. */
  rows: RunChartRow[];
  /** Every displayed point in time order, for inspection. */
  points: RunSeriesPoint[];
  domain: [number, number] | null;
  metadata: { originalCount: number; displayCount: number; gapSeconds: number };
}

/** The server already downsampled and split the series at pauses and gaps; this only shapes it for the plot. */
export function buildRunChartData(series: RunView["series"]): RunChartData {
  const rows: RunChartRow[] = [];
  const points: RunSeriesPoint[] = [];
  for (const line of series.lines) {
    if (!line.length) continue;
    if (rows.length) rows.push({ seconds: line[0]!.elapsedSeconds, pace: null, heartRate: null, power: null, cadence: null, elevation: null });
    for (const point of line) {
      rows.push({ seconds: point.elapsedSeconds, pace: point.paceSecondsPerKm, heartRate: point.heartRateBpm, power: point.powerWatts, cadence: point.cadenceStepsPerMinute, elevation: point.altitudeMeters });
      points.push(point);
    }
  }
  return {
    rows, points,
    domain: points.length ? [points[0]!.elapsedSeconds, points.at(-1)!.elapsedSeconds] : null,
    metadata: { originalCount: series.originalCount, displayCount: points.length, gapSeconds: series.gapSeconds },
  };
}

/** Index of the displayed point nearest to `seconds`, or null when nothing is displayed. */
export function inspectRunPoint(data: RunChartData, seconds: number): number | null {
  const { points } = data;
  if (!points.length || !Number.isFinite(seconds)) return null;
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (points[middle]!.elapsedSeconds < seconds) low = middle + 1;
    else high = middle;
  }
  const after = Math.min(low, points.length - 1);
  const before = Math.max(0, low - 1);
  return seconds - points[before]!.elapsedSeconds <= points[after]!.elapsedSeconds - seconds ? before : after;
}
