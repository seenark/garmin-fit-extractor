import { describe, expect, test } from "bun:test";
import type { RunSeriesPoint, RunView } from "./runs-types";
import { buildRunChartData, inspectRunPoint } from "./run-chart-data";

const point = (elapsedSeconds: number, overrides: Partial<RunSeriesPoint> = {}): RunSeriesPoint =>
  ({ elapsedSeconds, distanceMeters: elapsedSeconds * 3, paceSecondsPerKm: 333, heartRateBpm: 140, powerWatts: 0, cadenceStepsPerMinute: null, altitudeMeters: null, ...overrides });
const series = (lines: RunSeriesPoint[][], originalCount = 0): RunView["series"] => ({ gapSeconds: 5, originalCount, lines });

describe("run chart data", () => {
  test("separates server lines with a null row so pauses and gaps break the plot, and keeps zero distinct from missing", () => {
    const chart = buildRunChartData(series([[point(0), point(1)], [point(60)]], 3));
    expect(chart.rows.map((row) => [row.seconds, row.heartRate, row.power, row.cadence])).toEqual([
      [0, 140, 0, null], [1, 140, 0, null], [60, null, null, null], [60, 140, 0, null],
    ]);
    expect(chart.domain).toEqual([0, 60]);
    expect(chart.metadata).toEqual({ originalCount: 3, displayCount: 3, gapSeconds: 5 });
  });

  test("a single line adds no separator", () => {
    expect(buildRunChartData(series([[point(0), point(1), point(2)]])).rows).toHaveLength(3);
  });

  test("no points means no domain and nothing to inspect", () => {
    const chart = buildRunChartData(series([]));
    expect(chart.domain).toBeNull();
    expect(inspectRunPoint(chart, 5)).toBeNull();
  });

  test("inspection resolves to the nearest displayed point across lines", () => {
    const chart = buildRunChartData(series([[point(0), point(10)], [point(100)]]));
    expect(inspectRunPoint(chart, 4)).toBe(0);
    expect(inspectRunPoint(chart, 6)).toBe(1);
    expect(inspectRunPoint(chart, 70)).toBe(2);
    expect(inspectRunPoint(chart, -5)).toBe(0);
    expect(inspectRunPoint(chart, 500)).toBe(2);
  });
});
