import { expect, test } from "bun:test";
import { formatPaceTick } from "../formatters";
import { weightedPace } from "./pace";

const use = (distanceMeters: number | null, pace: number | null) => ({ distanceMeters, summary: { averagePaceSecondsPerKm: pace } });

test("a 3 km run at 6:00 and a 30 km run at 5:00 weigh by distance, not by count", () => {
  const pace = weightedPace([use(3000, 360), use(30_000, 300)]);
  expect(formatPaceTick(pace)).toBe("5:05");
});

test("a split run weighs by the distance used in this shoe", () => {
  expect(weightedPace([use(5000, 300), use(15_000, 360)])).toBe(345);
});

test("runs without a pace or a usable distance are left out", () => {
  expect(weightedPace([use(10_000, 300), use(10_000, null), use(null, 200), use(0, 100)])).toBe(300);
});

test("no pace at all gives null", () => {
  expect(weightedPace([])).toBeNull();
  expect(weightedPace([use(5000, null)])).toBeNull();
});
