import { describe, expect, test } from "bun:test";
import { elevationGain, limitationMessages, zoneColor, zoneSegments } from "./run-detail";
import type { RunSeriesPoint } from "./runs-types";

const point = (altitudeMeters: number | null): RunSeriesPoint => ({ elapsedSeconds: 0, distanceMeters: null, paceSecondsPerKm: null, heartRateBpm: null, powerWatts: null, cadenceStepsPerMinute: null, altitudeMeters });

describe("elevationGain", () => {
  test("sums climbs per line and never bridges a pause", () => {
    expect(elevationGain([[point(10), point(15), point(12), point(14)], [point(100), point(101)]])).toBe(8);
  });
  test("null when no altitude was recorded", () => {
    expect(elevationGain([[point(null), point(null)]])).toBeNull();
  });
});

describe("zoneSegments", () => {
  test("unknown seconds are omitted, zero seconds stay", () => {
    const bucket = (index: number, seconds: number | null) => ({ index, lowerBpm: null, upperBpmExclusive: null, seconds, deviceSeconds: null });
    const segments = zoneSegments([bucket(0, 60), bucket(1, 240), bucket(2, null), bucket(3, 0)]);
    expect(segments.map((s) => [s.label, s.seconds])).toEqual([["ต่ำกว่า Z1", 60], ["Z1", 240], ["สูงกว่า Z2", 0]]);
  });
});

describe("limitationMessages", () => {
  test("maps known codes, collapses unknown ones, hides raw codes", () => {
    const out = limitationMessages(["LEGACY_SOURCE_UNAVAILABLE"], [{ code: "SESSION_DISTANCE_MISMATCH" }, { code: "X_1" }, "X_2"]);
    expect(out).toHaveLength(3);
    expect(out.join(" ")).not.toMatch(/[A-Z]+_[A-Z0-9]+/);
  });
  test("empty when there are no warnings", () => {
    expect(limitationMessages([], undefined)).toEqual([]);
  });
});

describe("zoneColor", () => {
  const token = (name: string) => `var(--color-zone-${name})`;
  test("five buckets run blue to red", () => {
    expect(Array.from({ length: 5 }, (_, i) => zoneColor(i, 5))).toEqual(["blue", "green", "yellow", "orange", "red"].map(token));
  });
  test("fewer buckets spread across the ramp and stay distinct", () => {
    expect(Array.from({ length: 4 }, (_, i) => zoneColor(i, 4))).toEqual(["blue", "green", "orange", "red"].map(token));
    expect(zoneColor(0, 1)).toBe(token("blue"));
  });
  test("more than five buckets put gray below and purple above", () => {
    const colors = Array.from({ length: 7 }, (_, i) => zoneColor(i, 7));
    expect(colors).toEqual(["gray", "blue", "green", "yellow", "orange", "red", "purple"].map(token));
    expect(zoneColor(0, 6)).toBe(token("gray"));
    expect(zoneColor(5, 6)).toBe(token("purple"));
  });
});
