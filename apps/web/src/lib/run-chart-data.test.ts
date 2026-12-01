import { describe, expect, test } from "bun:test";
import type { RunLap, RunSeriesPoint, RunView } from "./runs-types";
import { buildRunChartData, hasMetric, inspectRunPoint, lapBoundaryKm, metricDomain } from "./run-chart-data";

const point = (elapsedSeconds: number, overrides: Partial<RunSeriesPoint> = {}): RunSeriesPoint =>
  ({ elapsedSeconds, distanceMeters: elapsedSeconds * 10, paceSecondsPerKm: 333, heartRateBpm: 140, powerWatts: null, cadenceStepsPerMinute: null, altitudeMeters: null, ...overrides });
const series = (lines: RunSeriesPoint[][]): RunView["series"] => ({ gapSeconds: 5, originalCount: 0, lines });

describe("run chart data", () => {
  test("x axis is kilometres and a null row separates server lines so pauses break the plot", () => {
    const chart = buildRunChartData(series([[point(0), point(100)], [point(200)]]));
    expect(chart.rows.map((row) => [row.km, row.heartRate])).toEqual([[0, 140], [1, 140], [2, null], [2, 140]]);
    expect(chart.domain).toEqual([0, 2]);
  });

  test("points without a distance are not plotted", () => {
    const chart = buildRunChartData(series([[point(0), point(50, { distanceMeters: null }), point(100)]]));
    expect(chart.points).toHaveLength(2);
    expect(buildRunChartData(series([[point(0, { distanceMeters: null })]])).domain).toBeNull();
  });

  test("a metric with no values is empty, not zero", () => {
    const chart = buildRunChartData(series([[point(0), point(100)]]));
    expect(hasMetric(chart.rows, "heartRate")).toBe(true);
    expect(hasMetric(chart.rows, "cadence")).toBe(false);
    expect(metricDomain(chart.rows, "cadence")).toBeNull();
    expect(metricDomain(chart.rows, "elevation")).toBeNull();
  });

  test("pace domain ignores a stop spike so moving pace keeps its range", () => {
    const paces = [...Array.from({ length: 98 }, (_, i) => 300 + (i % 10)), 1800, 2400];
    const chart = buildRunChartData(series([paces.map((paceSecondsPerKm, i) => point(i, { paceSecondsPerKm }))]));
    const [low, high] = metricDomain(chart.rows, "pace")!;
    expect(high).toBeLessThan(400);
    expect(low).toBeGreaterThanOrEqual(0);
    expect(low).toBeLessThanOrEqual(300);
    // Other metrics keep the full range.
    const hr = buildRunChartData(series([[point(0, { heartRateBpm: 100 }), point(1, { heartRateBpm: 200 })]]));
    expect(metricDomain(hr.rows, "heartRate")![1]).toBeGreaterThan(200);
  });

  test("no points means no domain and nothing to inspect", () => {
    const chart = buildRunChartData(series([]));
    expect(chart.domain).toBeNull();
    expect(inspectRunPoint(chart, 1)).toBeNull();
  });

  test("inspection resolves to the nearest plotted point across lines", () => {
    const chart = buildRunChartData(series([[point(0), point(100)], [point(1000)]]));
    expect(inspectRunPoint(chart, 0.4)).toBe(0);
    expect(inspectRunPoint(chart, 0.6)).toBe(1);
    expect(inspectRunPoint(chart, 7)).toBe(2);
    expect(inspectRunPoint(chart, -5)).toBe(0);
    expect(inspectRunPoint(chart, 50)).toBe(2);
  });

  test("lap marks are the starts of laps after the first, at the km of the nearest point", () => {
    const chart = buildRunChartData(series([[point(0), point(100), point(200)]]));
    const lap = (start: number | null): RunLap => ({ index: 0, startTime: null, endTime: null, startElapsedSeconds: start, endElapsedSeconds: null, trigger: null, summary: {} as RunLap["summary"] });
    expect(lapBoundaryKm(chart, [lap(0), lap(100), lap(null), lap(200)])).toEqual([1, 2]);
  });
});
