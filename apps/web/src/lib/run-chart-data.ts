import type { RunLap, RunSeriesPoint, RunView } from "./runs-types";

export type RunChartMetric = "pace" | "heartRate" | "cadence" | "elevation";
export interface RunChartRow {
  km: number;
  pace: number | null;
  heartRate: number | null;
  cadence: number | null;
  elevation: number | null;
}
export interface RunChartData {
  /** Chart rows; an all-null row separates two server lines so the plot breaks there. */
  rows: RunChartRow[];
  /** Every plotted point in distance order, for inspection. Points without a distance are not plotted. */
  points: RunSeriesPoint[];
  domain: [number, number] | null;
}

const km = (point: RunSeriesPoint) => point.distanceMeters! / 1000;

/** The server already downsampled and split the series at pauses and gaps; this only shapes it for the plot. */
export function buildRunChartData(series: RunView["series"]): RunChartData {
  const rows: RunChartRow[] = [];
  const points: RunSeriesPoint[] = [];
  for (const line of series.lines) {
    const placed = line.filter((point) => typeof point.distanceMeters === "number" && Number.isFinite(point.distanceMeters));
    if (!placed.length) continue;
    if (rows.length) rows.push({ km: km(placed[0]!), pace: null, heartRate: null, cadence: null, elevation: null });
    for (const point of placed) {
      rows.push({ km: km(point), pace: point.paceSecondsPerKm, heartRate: point.heartRateBpm, cadence: point.cadenceStepsPerMinute, elevation: point.altitudeMeters });
      points.push(point);
    }
  }
  return { rows, points, domain: points.length ? [km(points[0]!), km(points.at(-1)!)] : null };
}

export const hasMetric = (rows: readonly RunChartRow[], key: RunChartMetric) => rows.some((row) => row[key] !== null);

/**
 * Y range for a metric, padded. Pace uses the 5th to 95th percentile so a stop (minutes per km)
 * cannot flatten the moving pace line; the line is clipped to the plot instead.
 */
export function metricDomain(rows: readonly RunChartRow[], key: RunChartMetric): [number, number] | null {
  const values = rows.flatMap((row) => row[key] === null ? [] : [row[key]]).sort((a, b) => a - b);
  if (!values.length) return null;
  const at = (q: number) => values[Math.min(values.length - 1, Math.round(q * (values.length - 1)))]!;
  const minimum = key === "pace" ? at(0.05) : values[0]!;
  const maximum = key === "pace" ? at(0.95) : values.at(-1)!;
  // Pace ticks print as m:ss, so a near-flat pace line needs at least ±15 s/km or its ticks repeat.
  const padding = Math.max((maximum - minimum) * 0.08, key === "pace" ? 15 : 1);
  return [key === "elevation" ? minimum - padding : Math.max(0, minimum - padding), maximum + padding];
}

function nearest(points: readonly RunSeriesPoint[], target: number, at: (point: RunSeriesPoint) => number): number | null {
  if (!points.length || !Number.isFinite(target)) return null;
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (at(points[middle]!) < target) low = middle + 1;
    else high = middle;
  }
  const after = Math.min(low, points.length - 1);
  const before = Math.max(0, low - 1);
  return target - at(points[before]!) <= at(points[after]!) - target ? before : after;
}

/** Index of the plotted point nearest to `atKm`, or null when nothing is plotted. */
export const inspectRunPoint = (data: RunChartData, atKm: number) => nearest(data.points, atKm, km);

/** Kilometre marks where each lap after the first begins, placed via the elapsed time of the nearest plotted point. */
export function lapBoundaryKm(data: RunChartData, laps: readonly RunLap[]): number[] {
  const marks = new Set<number>();
  for (const lap of laps.slice(1)) {
    if (typeof lap.startElapsedSeconds !== "number") continue;
    const index = nearest(data.points, lap.startElapsedSeconds, (point) => point.elapsedSeconds);
    if (index !== null) marks.add(km(data.points[index]!));
  }
  return [...marks];
}
