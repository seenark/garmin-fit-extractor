import { describe, expect, test } from "bun:test";
import { baseInput, ctx, options, texts } from "./fixtures";
import { computeSplits, splitMarksKm } from "./splits";
import { renderShareSvg } from "./svg";
import type { RunSeriesPoint } from "../runs-types";

const point = (elapsedSeconds: number, distanceMeters: number | null): RunSeriesPoint => ({ elapsedSeconds, distanceMeters, paceSecondsPerKm: null, heartRateBpm: null, powerWatts: null, cadenceStepsPerMinute: null, altitudeMeters: null });
/** A steady 6:00/km run sampled every 500 m. */
const steady = (km: number): RunSeriesPoint[] => Array.from({ length: Math.ceil(km * 2) + 1 }, (_, i) => point(i * 180, Math.min(i * 500, km * 1000)));
const labelsFor = (km: number) => computeSplits({ distanceMeters: km * 1000, timerTimeSeconds: km * 360 }, [steady(km)])?.map((split) => split.label) ?? null;

describe("split marks", () => {
  test("10.24 km → 3, 5, 8, 10.24 KM", () => expect(labelsFor(10.24)).toEqual(["3 KM", "5 KM", "8 KM", "10.24 KM"]));
  test("3.5 km → every whole km then the total", () => expect(labelsFor(3.5)).toEqual(["1 KM", "2 KM", "3 KM", "3.5 KM"]));
  test("4.0 km → 1, 2, 3, 4 with no duplicates", () => expect(splitMarksKm(4)).toEqual([1, 2, 3, 4]));
  test("under 1 km hides the row", () => expect(labelsFor(.8)).toBeNull());
});

describe("split times", () => {
  test("interpolates linearly between bracketing samples; the final mark is the timer time", () => {
    const series = [[point(0, 0), point(300, 1000), point(900, 3000), point(1500, 5000)]];
    const splits = computeSplits({ distanceMeters: 5000, timerTimeSeconds: 1490 }, series)!;
    expect(splits.map((split) => split.label)).toEqual(["1 KM", "3 KM", "4 KM", "5 KM"]);
    expect(splits.find((split) => split.label === "1 KM")!.time).toBe("5:00");
    expect(splits.find((split) => split.label === "3 KM")!.time).toBe("15:00");
    expect(splits.at(-1)).toEqual({ label: "5 KM", time: "24:50" });
  });

  test("hours use h:mm:ss", () => {
    const splits = computeSplits({ distanceMeters: 20000, timerTimeSeconds: 7322 }, [[point(0, 0), point(7322, 20000)]])!;
    expect(splits.at(-1)!.time).toBe("2:02:02");
  });

  test("samples with null distances are skipped", () => {
    const withGaps = [[point(0, 0), point(100, null), point(600, 1000), point(1200, 2000)]];
    expect(computeSplits({ distanceMeters: 2000, timerTimeSeconds: 1200 }, withGaps)!.map((split) => split.time)).toEqual(["10:00", "20:00"]);
  });

  test("no series distance hides the whole row instead of showing only the total", () => {
    expect(computeSplits({ distanceMeters: 2000, timerTimeSeconds: 1200 }, [[point(0, null)]])).toBeNull();
    expect(computeSplits({ distanceMeters: 2000, timerTimeSeconds: 1200 }, [])).toBeNull();
  });
});

describe("splits row in the SVG", () => {
  const input = { ...baseInput, summary: { ...baseInput.summary, distanceMeters: 5000, timerTimeSeconds: 1800 }, series: [[point(0, 0), point(900, 2500), point(1800, 5000)]] };
  test("drawn when showSplits is on, absent when off", () => {
    const on = texts(renderShareSvg(input, options({ showSplits: true }), ctx)).map((item) => item.text);
    const off = texts(renderShareSvg(input, options({ showSplits: false }), ctx)).map((item) => item.text);
    expect(on).toContain("5 KM");
    expect(on).toContain("30:00");
    expect(off).not.toContain("5 KM");
  });
});
