import { expect, test } from "bun:test";
import { baseInput, options } from "./fixtures";
import { SHARE_METRIC_IDS } from "./metrics";
import { buildShareCardModel, type ShareInput } from "./model";
import { momentK } from "./video";

// A run that speeds up and climbs while its heart rate drifts up, so every metric moves at its own rate.
const N = 60, TOTAL_M = 10_260;
const series = Array.from({ length: N + 1 }, (_, i) => ({
  elapsedSeconds: i * 60, distanceMeters: TOTAL_M * (i / N) * (.8 + .2 * i / N), paceSecondsPerKm: null,
  heartRateBpm: 120 + i, powerWatts: 200 + (i % 7), cadenceStepsPerMinute: 160 + (i % 5), altitudeMeters: 10 + i * 2 + (i % 2) * 3,
}));
const run: ShareInput = { ...baseInput, series: [series], summary: { ...baseInput.summary, distanceMeters: TOTAL_M, timerTimeSeconds: N * 60 } };
const model = buildShareCardModel(run, options({ showSplits: true }));
const grid = Array.from({ length: 101 }, (_, i) => i / 100);
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

test("distance and timer only grow and are exactly 1 when the route is whole", () => {
  for (const metric of ["distance", "timer"] as const) {
    const ks = grid.map((drawn) => momentK(model, metric, drawn));
    expect(ks[0]).toBe(0);
    for (let i = 1; i < ks.length; i += 1) expect(ks[i]!).toBeGreaterThanOrEqual(ks[i - 1]!);
    expect(ks[ks.length - 1]).toBe(1);
  }
});

test("pace is the average pace so far over the final pace", () => {
  // 5 km is a split mark; the split clock is rounded to the second, the series time is not.
  const drawn = 5000 / TOTAL_M, split = model.splits!.find((s) => s.label === "5 KM")!;
  const [m, s] = split.time.split(":").map(Number) as [number, number];
  const timeSoFar = m! * 60 + s!;
  expect(momentK(model, "pace", drawn)).toBeCloseTo(timeSoFar / (drawn * N * 60), 3);
  // series check: distance(t) crosses 5 km between two samples
  const i = series.findIndex((p) => p.distanceMeters >= 5000);
  const a = series[i - 1]!, b = series[i]!;
  const t = a.elapsedSeconds + (5000 - a.distanceMeters) / (b.distanceMeters - a.distanceMeters) * 60;
  expect(Math.abs(timeSoFar - t)).toBeLessThanOrEqual(.5);
  // early in the run it is slower than the final average (k > 1)
  expect(momentK(model, "pace", .1)).toBeGreaterThan(1);
});

test("heart rate, power and cadence are the running time-weighted average over the final one", () => {
  const at = 30, drawn = series[at]!.distanceMeters / TOTAL_M;
  for (const [metric, field] of [["heartRate", "heartRateBpm"], ["power", "powerWatts"], ["cadence", "cadenceStepsPerMinute"]] as const) {
    const upTo = (n: number) => mean(series.slice(1, n + 1).map((p) => p[field]));
    expect(momentK(model, metric, drawn)).toBeCloseTo(upTo(at) / upTo(N), 9);
  }
});

test("every metric is exactly 1 when whole and finite (averages positive) at the very start", () => {
  for (const metric of SHARE_METRIC_IDS) {
    expect(momentK(model, metric, 1)).toBe(1);
    expect(momentK(model, metric, 1.5)).toBe(1);
    for (const drawn of [0, 1e-9, .001]) expect(Number.isFinite(momentK(model, metric, drawn))).toBe(true);
  }
  for (const metric of ["pace", "heartRate", "power", "cadence"] as const) expect(momentK(model, metric, 0)).toBeGreaterThan(0);
});

test("averages over the first 2% of distance are held, not read from the first noisy samples", () => {
  expect(momentK(model, "heartRate", .001)).toBe(momentK(model, "heartRate", .02));
  expect(momentK(model, "pace", .001)).toBe(momentK(model, "pace", .02));
});

test("elevation gain so far grows to the still's gain", () => {
  const ks = grid.map((drawn) => momentK(model, "elevationGain", drawn));
  expect(ks[0]).toBe(0);
  for (let i = 1; i < ks.length; i += 1) expect(ks[i]!).toBeGreaterThanOrEqual(ks[i - 1]!);
  expect(ks[ks.length - 1]).toBe(1);
});

test("without series data distance and timer follow the drawing, pace is flat and averages show their final value", () => {
  const bare = buildShareCardModel({ ...run, series: [] }, options({ showSplits: true }));
  expect(momentK(bare, "distance", .4)).toBe(.4);
  expect(momentK(bare, "timer", .4)).toBe(.4);
  for (const metric of ["pace", "heartRate", "power", "cadence", "elevationGain"] as const) {
    for (const drawn of [0, .3, .99]) expect(momentK(bare, metric, drawn)).toBe(1);
  }
});

test("hiding the splits does not change the moment numbers", () => {
  const hidden = buildShareCardModel(run, options({ showSplits: false }));
  for (const metric of ["timer", "pace", "heartRate"] as const) {
    for (const drawn of [.1, .5, .9]) expect(momentK(hidden, metric, drawn)).toBe(momentK(model, metric, drawn));
  }
});
